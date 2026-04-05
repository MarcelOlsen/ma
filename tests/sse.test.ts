import { describe, test, expect } from "bun:test"
import { Type } from "@sinclair/typebox"
import { Ma } from "../src/core/app"

/** Parse a raw SSE stream body into an array of event objects. */
async function parseSSE(res: Response): Promise<Array<{ event?: string; id?: string; data: unknown }>> {
  const text = await res.text()
  const events: Array<{ event?: string; id?: string; data: unknown }> = []
  let current: { event?: string; id?: string; data?: string } = {}

  for (const line of text.split("\n")) {
    if (line.startsWith("event:")) {
      current.event = line.slice(6).trim()
    } else if (line.startsWith("id:")) {
      current.id = line.slice(3).trim()
    } else if (line.startsWith("data:")) {
      current.data = line.slice(5).trim()
    } else if (line === "" && current.data !== undefined) {
      events.push({ ...current, data: JSON.parse(current.data) })
      current = {}
    }
  }
  return events
}

describe("c.sse()", () => {
  test("returns text/event-stream response", async () => {
    const app = new Ma()
      .get("/events", (c) => c.sse(async (emit) => { emit({ n: 1 }) }))

    const res = await app.handle(new Request("http://localhost/events"))
    expect(res.headers.get("content-type")).toContain("text/event-stream")
  })

  test("emits data as SSE-formatted chunks", async () => {
    const app = new Ma()
      .get("/events", (c) => c.sse(async (emit) => {
        emit({ n: 1 })
        emit({ n: 2 })
        emit({ n: 3 })
      }))

    const res = await app.handle(new Request("http://localhost/events"))
    const events = await parseSSE(res)
    expect(events).toEqual([{ data: { n: 1 } }, { data: { n: 2 } }, { data: { n: 3 } }])
  })

  test("emit with event name sets 'event:' field", async () => {
    const app = new Ma()
      .get("/events", (c) => c.sse(async (emit) => {
        emit({ msg: "hello" }, { event: "update" })
      }))

    const res = await app.handle(new Request("http://localhost/events"))
    const events = await parseSSE(res)
    expect(events[0]).toEqual({ event: "update", data: { msg: "hello" } })
  })

  test("emit with id sets 'id:' field", async () => {
    const app = new Ma()
      .get("/events", (c) => c.sse(async (emit) => {
        emit({ v: 1 }, { id: "42" })
      }))

    const res = await app.handle(new Request("http://localhost/events"))
    const events = await parseSSE(res)
    expect(events[0]).toEqual({ id: "42", data: { v: 1 } })
  })

  test("stream closes after fn resolves", async () => {
    const app = new Ma()
      .get("/events", (c) => c.sse(async (emit) => {
        emit({ done: false })
        emit({ done: true })
        // fn returns — stream closes
      }))

    const res = await app.handle(new Request("http://localhost/events"))
    const events = await parseSSE(res)
    expect(events).toHaveLength(2)
  })

  test("typed schema — emit accepts Static<TSchema>", async () => {
    const schema = Type.Object({ count: Type.Number(), label: Type.String() })

    const app = new Ma()
      .get("/events", (c) => c.sse(schema, async (emit) => {
        emit({ count: 1, label: "first" })
        emit({ count: 2, label: "second" })
      }))

    const res = await app.handle(new Request("http://localhost/events"))
    const events = await parseSSE(res)
    expect(events).toEqual([
      { data: { count: 1, label: "first" } },
      { data: { count: 2, label: "second" } },
    ])
  })

  test("context state is accessible inside sse fn", async () => {
    const app = new Ma()
      .derive(() => ({ multiplier: 10 }))
      .get("/events", (c) => c.sse(async (emit) => {
        emit({ value: 5 * c.get("multiplier") })
      }))

    const res = await app.handle(new Request("http://localhost/events"))
    const events = await parseSSE(res)
    expect(events[0]).toEqual({ data: { value: 50 } })
  })
})
