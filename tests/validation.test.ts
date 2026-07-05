import { describe, expect, test } from "bun:test"
import { z } from "zod"
import { Ma } from "../src/index"
import { standard } from "./assert"

const req = (path: string, init?: RequestInit) => new Request(`http://test.local${path}`, init)

const postJson = (path: string, body: unknown) =>
  req(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })

describe("validation with zod", () => {
  const app = new Ma()
    .post("/users", { body: z.object({ name: z.string() }) }, (c) => c.body)
    .get(
      "/search",
      { query: z.object({ page: z.coerce.number(), tag: z.string().optional() }) },
      (c) => c.query,
    )
    .get("/items/:id", { params: z.object({ id: z.coerce.number() }) }, (c) => c.params)
    .post(
      "/transform",
      { body: z.object({ word: z.string().transform((s) => s.length) }) },
      (c) => ({ length: c.body.word }),
    )

  test("valid body passes through", async () => {
    const res = await app.handle(postJson("/users", { name: "Alice" }))
    expect(await res.json()).toEqual({ name: "Alice" })
  })

  test("invalid body → structured 400", async () => {
    const res = await app.handle(postJson("/users", { name: 7 }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe("Validation failed")
    expect(body.source).toBe("body")
    expect(body.issues).toEqual([{ path: "/name", message: expect.stringContaining("string") }])
  })

  test("query coercion turns strings into numbers", async () => {
    const res = await app.handle(req("/search?page=3"))
    expect(await res.json()).toEqual({ page: 3 })
  })

  test("invalid query → 400 with source query", async () => {
    const res = await app.handle(req("/search?page=abc"))
    expect(res.status).toBe(400)
    expect((await res.json()).source).toBe("query")
  })

  test("params schema coerces and replaces c.params", async () => {
    const res = await app.handle(req("/items/42"))
    expect(await res.json()).toEqual({ id: 42 })
  })

  test("body transforms reach the handler post-transform", async () => {
    const res = await app.handle(postJson("/transform", { word: "seven!!" }))
    expect(await res.json()).toEqual({ length: 7 })
  })
})

describe("validation interop", () => {
  test("a hand-rolled Standard Schema works — no library required", async () => {
    const evenNumber = standard<{ n: number }>((value) => {
      const n = (value as { n?: unknown })?.n
      if (typeof n !== "number" || n % 2 !== 0) {
        return { issues: [{ message: "n must be an even number", path: ["n"] }] }
      }
      return { value: { n } }
    })
    const app = new Ma().post("/even", { body: evenNumber }, (c) => c.body)

    const ok = await app.handle(postJson("/even", { n: 4 }))
    expect(await ok.json()).toEqual({ n: 4 })

    const bad = await app.handle(postJson("/even", { n: 3 }))
    expect(bad.status).toBe(400)
    expect((await bad.json()).issues).toEqual([{ path: "/n", message: "n must be an even number" }])
  })

  test("async validate functions are awaited", async () => {
    const asyncSchema = standard<string>(() => ({ value: "checked" }))
    const wrapped = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: async (value: unknown) => asyncSchema["~standard"].validate(value),
      },
    }
    const app = new Ma().post("/async", { body: wrapped }, (c) => ({ body: c.body }))
    const res = await app.handle(postJson("/async", "anything"))
    expect(await res.json()).toEqual({ body: "checked" })
  })
})

describe("body parsing", () => {
  test("malformed JSON → 400 before validation", async () => {
    const app = new Ma().post("/x", { body: z.object({}) }, () => "never")
    const res = await app.handle(
      req("/x", { method: "POST", headers: { "content-type": "application/json" }, body: "{oops" }),
    )
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("Malformed JSON")
  })

  test("urlencoded forms parse into an object", async () => {
    const app = new Ma().post("/form", (c) => c.body)
    const res = await app.handle(
      req("/form", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "a=1&b=two&a=3",
      }),
    )
    expect(await res.json()).toEqual({ a: ["1", "3"], b: "two" })
  })

  test("multipart forms parse into an object", async () => {
    const form = new FormData()
    form.set("name", "Alice")
    const app = new Ma().post("/form", (c) => c.body)
    const res = await app.handle(req("/form", { method: "POST", body: form }))
    expect(await res.json()).toEqual({ name: "Alice" })
  })

  test("GET requests skip body parsing entirely", async () => {
    const app = new Ma().get("/x", (c) => ({ body: c.body }))
    const res = await app.handle(req("/x"))
    expect(await res.json()).toEqual({ body: null })
  })
})
