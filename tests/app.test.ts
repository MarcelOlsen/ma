import { describe, expect, test } from "bun:test"
import { Type } from "@sinclair/typebox"
import { Ma } from "../src/core/app"

describe("Ma", () => {
  // ---------------------------------------------------------------------------
  // Basic routing
  // ---------------------------------------------------------------------------

  test("GET route returns json", async () => {
    const app = new Ma()
      .get("/hello", (c) => c.json({ message: "world" }))

    const res = await app.handle(new Request("http://localhost/hello"))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ message: "world" })
  })

  test("POST route returns json", async () => {
    const app = new Ma()
      .post("/items", (c) => c.json({ created: true }))

    const res = await app.handle(new Request("http://localhost/items", { method: "POST" }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ created: true })
  })

  test("404 for unregistered path", async () => {
    const app = new Ma().get("/hello", (c) => c.json({}))

    const res = await app.handle(new Request("http://localhost/nope"))
    expect(res.status).toBe(404)
  })

  test("method mismatch returns 404", async () => {
    const app = new Ma().get("/hello", (c) => c.json({}))

    const res = await app.handle(new Request("http://localhost/hello", { method: "POST" }))
    expect(res.status).toBe(404)
  })

  // ---------------------------------------------------------------------------
  // Path params
  // ---------------------------------------------------------------------------

  test("path params are parsed", async () => {
    const app = new Ma()
      .get("/users/:id", (c) => c.json({ id: c.params["id"] }))

    const res = await app.handle(new Request("http://localhost/users/42"))
    expect(await res.json()).toEqual({ id: "42" })
  })

  // ---------------------------------------------------------------------------
  // Query params
  // ---------------------------------------------------------------------------

  test("query params are parsed", async () => {
    const app = new Ma()
      .get("/search", (c) => c.json({ q: c.query["q"] }))

    const res = await app.handle(new Request("http://localhost/search?q=hello"))
    expect(await res.json()).toEqual({ q: "hello" })
  })

  // ---------------------------------------------------------------------------
  // Body parsing
  // ---------------------------------------------------------------------------

  test("JSON body is parsed for POST", async () => {
    const app = new Ma()
      .post("/items", (c) => c.json({ received: c.body }))

    const res = await app.handle(new Request("http://localhost/items", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "thing" }),
    }))
    expect(await res.json()).toEqual({ received: { name: "thing" } })
  })

  test("malformed JSON returns 400", async () => {
    const app = new Ma()
      .post("/items", (c) => c.json({}))

    const res = await app.handle(new Request("http://localhost/items", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "not json{{{",
    }))
    expect(res.status).toBe(400)
  })

  // ---------------------------------------------------------------------------
  // TypeBox validation
  // ---------------------------------------------------------------------------

  test("validates params schema", async () => {
    const app = new Ma()
      .get("/users/:id", {
        params: Type.Object({ id: Type.String({ minLength: 1 }) }),
      }, (c) => c.json({ id: c.params.id }))

    const ok = await app.handle(new Request("http://localhost/users/42"))
    expect(ok.status).toBe(200)
  })

  test("rejects invalid body schema", async () => {
    const app = new Ma()
      .post("/items", {
        body: Type.Object({ name: Type.String() }),
      }, (c) => c.json({ ok: true }))

    const res = await app.handle(new Request("http://localhost/items", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: 123 }),
    }))
    expect(res.status).toBe(400)
  })

  test("rejects invalid query schema", async () => {
    const app = new Ma()
      .get("/search", {
        query: Type.Object({ q: Type.String(), page: Type.String() }),
      }, (c) => c.json({ q: c.query.q }))

    // Missing required "page" param
    const res = await app.handle(new Request("http://localhost/search?q=hi"))
    expect(res.status).toBe(400)
  })

  // ---------------------------------------------------------------------------
  // Derive
  // ---------------------------------------------------------------------------

  test("derive adds to context state", async () => {
    const app = new Ma()
      .derive(() => ({ db: "postgres" as const }))
      .get("/test", (c) => c.json({ db: c.get("db") }))

    const res = await app.handle(new Request("http://localhost/test"))
    expect(await res.json()).toEqual({ db: "postgres" })
  })

  test("multiple derives chain", async () => {
    const app = new Ma()
      .derive(() => ({ a: 1 }))
      .derive((c) => ({ b: c.get("a") + 1 }))
      .get("/test", (c) => c.json({ a: c.get("a"), b: c.get("b") }))

    const res = await app.handle(new Request("http://localhost/test"))
    expect(await res.json()).toEqual({ a: 1, b: 2 })
  })

  // ---------------------------------------------------------------------------
  // Hooks
  // ---------------------------------------------------------------------------

  test("onRequest hook can short-circuit", async () => {
    const app = new Ma()
      .onRequest(() => new Response("blocked", { status: 403 }))
      .get("/test", (c) => c.json({ ok: true }))

    const res = await app.handle(new Request("http://localhost/test"))
    expect(res.status).toBe(403)
  })

  test("onError hook catches handler errors", async () => {
    const app = new Ma()
      .onError((_c, err) => new Response(String(err), { status: 500 }))
      .get("/boom", () => { throw new Error("kaboom") })

    const res = await app.handle(new Request("http://localhost/boom"))
    expect(res.status).toBe(500)
    expect(await res.text()).toBe("Error: kaboom")
  })

  // ---------------------------------------------------------------------------
  // All HTTP methods
  // ---------------------------------------------------------------------------

  test("all HTTP methods work", async () => {
    const app = new Ma()
      .get("/test", (c) => c.json({ m: "GET" }))
      .post("/test", (c) => c.json({ m: "POST" }))
      .put("/test", (c) => c.json({ m: "PUT" }))
      .delete("/test", (c) => c.json({ m: "DELETE" }))
      .patch("/test", (c) => c.json({ m: "PATCH" }))

    for (const method of ["GET", "POST", "PUT", "DELETE", "PATCH"] as const) {
      const res = await app.handle(new Request("http://localhost/test", { method }))
      expect(await res.json()).toEqual({ m: method })
    }
  })

  // ---------------------------------------------------------------------------
  // Chaining
  // ---------------------------------------------------------------------------

  test("methods are chainable", async () => {
    const app = new Ma()
      .get("/a", (c) => c.json({ route: "a" }))
      .get("/b", (c) => c.json({ route: "b" }))
      .post("/c", (c) => c.json({ route: "c" }))

    const a = await app.handle(new Request("http://localhost/a"))
    const b = await app.handle(new Request("http://localhost/b"))
    const c = await app.handle(new Request("http://localhost/c", { method: "POST" }))

    expect(await a.json()).toEqual({ route: "a" })
    expect(await b.json()).toEqual({ route: "b" })
    expect(await c.json()).toEqual({ route: "c" })
  })
})
