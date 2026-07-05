import { describe, expect, test } from "bun:test"
import { z } from "zod"
import { HttpError, Ma, mc } from "../src/index"

const req = (path: string, init?: RequestInit) => new Request(`http://test.local${path}`, init)

describe("HttpError", () => {
  test("status only → status text body", async () => {
    const app = new Ma().get("/", () => {
      throw new HttpError(401)
    })
    const res = await app.handle(req("/"))
    expect(res.status).toBe(401)
    expect(await res.text()).toBe("HTTP 401")
  })

  test("string body → text response", async () => {
    const app = new Ma().get("/", () => {
      throw new HttpError(403, "no entry")
    })
    const res = await app.handle(req("/"))
    expect(res.status).toBe(403)
    expect(await res.text()).toBe("no entry")
  })

  test("object body → JSON response", async () => {
    const app = new Ma().get("/", () => {
      throw new HttpError(422, { reason: "unprocessable" })
    })
    const res = await app.handle(req("/"))
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ reason: "unprocessable" })
  })

  test("unknown thrown values → 500", async () => {
    const app = new Ma().get("/", () => {
      throw new Error("boom")
    })
    const res = await app.handle(req("/"))
    expect(res.status).toBe(500)
    expect(await res.text()).toBe("Internal Server Error")
  })
})

describe("c.error", () => {
  const app = new Ma().get(
    "/users/:id",
    {
      response: z.object({ id: z.string(), name: z.string() }),
      errors: {
        404: z.object({ message: z.string() }),
        403: z.object({ message: z.string(), required: z.string() }),
      },
    },
    (c) => {
      if (c.params.id === "0") return c.error(404, { message: "no such user" })
      if (c.params.id === "1") return c.error(403, { message: "forbidden", required: "admin" })
      return { id: c.params.id, name: "Alice" }
    },
  )

  test("success path", async () => {
    const res = await app.handle(req("/users/7"))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ id: "7", name: "Alice" })
  })

  test("typed error carries its status and JSON payload", async () => {
    const res = await app.handle(req("/users/0"))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ message: "no such user" })
  })

  test("client narrows the discriminated union at runtime", async () => {
    const client = mc(app)
    const res = await client.users[":id"].get({ id: "1" })
    expect(res.ok).toBe(false)
    if (!res.ok && res.status === 403) {
      expect(res.data.required).toBe("admin")
    } else {
      throw new Error("expected a 403 result")
    }
  })
})

describe("onError", () => {
  test("hook can take over any thrown error", async () => {
    const app = new Ma()
      .onError((_c, error) => Response.json({ handled: (error as Error).message }, { status: 599 }))
      .get("/", () => {
        throw new Error("custom")
      })
    const res = await app.handle(req("/"))
    expect(res.status).toBe(599)
    expect(await res.json()).toEqual({ handled: "custom" })
  })

  test("hook declining (void) falls back to HttpError resolution", async () => {
    const seen: unknown[] = []
    const app = new Ma()
      .onError((_c, error) => {
        seen.push(error)
      })
      .get("/", () => {
        throw new HttpError(404, "gone")
      })
    const res = await app.handle(req("/"))
    expect(res.status).toBe(404)
    expect(seen).toHaveLength(1)
  })

  test("errors thrown in derives are also routed to onError", async () => {
    const app = new Ma()
      .onError(() => new Response("derive blew up", { status: 502 }))
      .derive(() => {
        throw new Error("db down")
      })
      .get("/", () => "unreachable")
    const res = await app.handle(req("/"))
    expect(res.status).toBe(502)
  })
})
