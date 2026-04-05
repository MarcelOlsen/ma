import { describe, expect, test } from "bun:test"
import { Ma } from "../src/core/app"

describe("plain return values", () => {
  test("object → JSON response", async () => {
    const app = new Ma().get("/", () => ({ hello: "world" }))
    const res = await app.handle(new Request("http://localhost/"))
    expect(res.headers.get("content-type")).toContain("application/json")
    expect(await res.json()).toEqual({ hello: "world" })
  })

  test("array → JSON response", async () => {
    const app = new Ma().get("/", () => [1, 2, 3])
    const res = await app.handle(new Request("http://localhost/"))
    expect(res.headers.get("content-type")).toContain("application/json")
    expect(await res.json()).toEqual([1, 2, 3])
  })

  test("string → text/plain response", async () => {
    const app = new Ma().get("/", () => "hello")
    const res = await app.handle(new Request("http://localhost/"))
    expect(res.headers.get("content-type")).toContain("text/plain")
    expect(await res.text()).toBe("hello")
  })

  test("number → status-only response", async () => {
    const app = new Ma().get("/gone", () => 410)
    const res = await app.handle(new Request("http://localhost/gone"))
    expect(res.status).toBe(410)
  })

  test("null → 204 No Content", async () => {
    const app = new Ma().get("/", () => null)
    const res = await app.handle(new Request("http://localhost/"))
    expect(res.status).toBe(204)
  })

  test("undefined → 204 No Content", async () => {
    const app = new Ma().get("/", () => undefined)
    const res = await app.handle(new Request("http://localhost/"))
    expect(res.status).toBe(204)
  })

  test("explicit Response passthrough", async () => {
    const app = new Ma().get("/", () => new Response("raw", { status: 201 }))
    const res = await app.handle(new Request("http://localhost/"))
    expect(res.status).toBe(201)
    expect(await res.text()).toBe("raw")
  })

  test("c.json() still works and is preferred for typed routes", async () => {
    const app = new Ma().get("/", (c) => c.json({ typed: true }, { status: 201 }))
    const res = await app.handle(new Request("http://localhost/"))
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ typed: true })
  })

  test("async handler returning plain value", async () => {
    const app = new Ma().get("/", async () => {
      await Promise.resolve()
      return { async: true }
    })
    const res = await app.handle(new Request("http://localhost/"))
    expect(await res.json()).toEqual({ async: true })
  })

  test("plain return is typed correctly in the route map", () => {
    const app = new Ma().get("/users", () => [{ id: 1, name: "Alice" }])
    type Output = typeof app["_routes"]["GET /users"]["output"]
    const _proof: Output = [{ id: 1, name: "Alice" }]
    expect(_proof[0].id).toBe(1)
  })
})
