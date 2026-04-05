import { describe, expect, test } from "bun:test"
import { Context } from "../src/core/context"

function makeCtx(overrides: {
  url?: string
  method?: string
  params?: Record<string, string>
  body?: unknown
  query?: Record<string, string>
  state?: Record<string, unknown>
  headers?: Record<string, string>
} = {}) {
  return new Context({
    req: new Request(overrides.url ?? "http://localhost/test", {
      method: overrides.method ?? "GET",
      ...(overrides.headers ? { headers: overrides.headers } : {}),
    }),
    params: overrides.params ?? {},
    body: overrides.body ?? null,
    query: overrides.query ?? {},
    state: overrides.state ?? {},
  })
}

describe("Context", () => {
  // ---------------------------------------------------------------------------
  // Derived state
  // ---------------------------------------------------------------------------

  test("get/set derived state", () => {
    const c = makeCtx({ state: { db: "postgres" } })
    expect(c.get("db")).toBe("postgres")

    c.set("auth", { userId: 1 })
    expect(c.get("auth")).toEqual({ userId: 1 })
  })

  // ---------------------------------------------------------------------------
  // Parsed inputs
  // ---------------------------------------------------------------------------

  test("params returns parsed path params", () => {
    const c = makeCtx({ params: { id: "42", slug: "hello" } })
    expect(c.params).toEqual({ id: "42", slug: "hello" })
  })

  test("body returns parsed body", () => {
    const c = makeCtx({ body: { name: "Alice", age: 30 } })
    expect(c.body).toEqual({ name: "Alice", age: 30 })
  })

  test("query returns parsed query params", () => {
    const c = makeCtx({ query: { page: "1", limit: "20" } })
    expect(c.query).toEqual({ page: "1", limit: "20" })
  })

  // ---------------------------------------------------------------------------
  // Response methods
  // ---------------------------------------------------------------------------

  test("json() returns JSON response with correct headers", async () => {
    const c = makeCtx()
    const res = c.json({ ok: true })

    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8")
    expect(await res.json()).toEqual({ ok: true })
  })

  test("json() respects custom status and headers", async () => {
    const c = makeCtx()
    const res = c.json({ error: "not found" }, {
      status: 404,
      headers: { "x-custom": "yes" },
    })

    expect(res.status).toBe(404)
    expect(res.headers.get("x-custom")).toBe("yes")
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8")
  })

  test("text() returns plain text response", async () => {
    const c = makeCtx()
    const res = c.text("hello world")

    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8")
    expect(await res.text()).toBe("hello world")
  })

  test("html() returns HTML response", async () => {
    const c = makeCtx()
    const res = c.html("<h1>Hi</h1>")

    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8")
    expect(await res.text()).toBe("<h1>Hi</h1>")
  })

  test("redirect() returns 302 by default", () => {
    const c = makeCtx()
    const res = c.redirect("/login")

    expect(res.status).toBe(302)
    expect(res.headers.get("location")).toBe("/login")
  })

  test("redirect() accepts custom status", () => {
    const c = makeCtx()
    const res = c.redirect("/new", 301)

    expect(res.status).toBe(301)
    expect(res.headers.get("location")).toBe("/new")
  })

  test("status() returns bare response with code", () => {
    const c = makeCtx()
    const res = c.status(204)

    expect(res.status).toBe(204)
  })

  // ---------------------------------------------------------------------------
  // Convenience getters
  // ---------------------------------------------------------------------------

  test("method returns request method", () => {
    const c = makeCtx({ method: "POST" })
    expect(c.method).toBe("POST")
  })

  test("path returns pathname", () => {
    const c = makeCtx({ url: "http://localhost/users/123?q=test" })
    expect(c.path).toBe("/users/123")
  })

  test("header() reads request headers", () => {
    const c = makeCtx({ headers: { authorization: "Bearer tok" } })
    expect(c.header("authorization")).toBe("Bearer tok")
    expect(c.header("x-missing")).toBeNull()
  })
})
