import { describe, expect, test } from "bun:test"
import { Ma } from "../src/index"

const req = (path: string, init?: RequestInit) => new Request(`http://test.local${path}`, init)

describe("context", () => {
  test("exposes method, path, url and headers", async () => {
    const app = new Ma().get("/info", (c) => ({
      method: c.method,
      path: c.path,
      host: c.url.host,
      ua: c.header("user-agent"),
    }))
    const res = await app.handle(req("/info", { headers: { "user-agent": "test-agent" } }))
    expect(await res.json()).toEqual({
      method: "GET",
      path: "/info",
      host: "test.local",
      ua: "test-agent",
    })
  })

  test("query params arrive as strings", async () => {
    const app = new Ma().get("/q", (c) => c.query)
    const res = await app.handle(req("/q?a=1&b=two"))
    expect(await res.json()).toEqual({ a: "1", b: "two" })
  })

  test("set/get state round-trips within a request", async () => {
    const app = new Ma().get("/", (c) => {
      c.set("late", "value")
      return { late: (c as unknown as { get(k: string): unknown }).get("late") }
    })
    expect(await (await app.handle(req("/"))).json()).toEqual({ late: "value" })
  })

  test("c.text and c.html set content types", async () => {
    const app = new Ma().get("/t", (c) => c.text("plain")).get("/h", (c) => c.html("<b>bold</b>"))
    expect((await app.handle(req("/t"))).headers.get("content-type")).toContain("text/plain")
    expect((await app.handle(req("/h"))).headers.get("content-type")).toContain("text/html")
  })
})

describe("cookies", () => {
  test("reads request cookies, including quoted and encoded values", async () => {
    const app = new Ma().get("/", (c) => ({
      session: c.cookie("session"),
      quoted: c.cookie("quoted"),
      encoded: c.cookie("encoded"),
      missing: c.cookie("missing") ?? null,
    }))
    const res = await app.handle(
      req("/", { headers: { cookie: 'session=abc; quoted="q v"; encoded=a%20b' } }),
    )
    expect(await res.json()).toEqual({
      session: "abc",
      quoted: "q v",
      encoded: "a b",
      missing: null,
    })
  })

  test("setCookie serializes attributes onto the response", async () => {
    const app = new Ma().get("/", (c) => {
      c.setCookie("session", "s1", {
        httpOnly: true,
        secure: true,
        maxAge: 3600,
        path: "/",
        sameSite: "strict",
      })
      return "ok"
    })
    const header = (await app.handle(req("/"))).headers.get("set-cookie")
    expect(header).toContain("session=s1")
    expect(header).toContain("Max-Age=3600")
    expect(header).toContain("Path=/")
    expect(header).toContain("SameSite=Strict")
    expect(header).toContain("HttpOnly")
    expect(header).toContain("Secure")
  })

  test("multiple cookies each get their own header", async () => {
    const app = new Ma().get("/", (c) => {
      c.setCookie("a", "1")
      c.setCookie("b", "2")
      return "ok"
    })
    const res = await app.handle(req("/"))
    expect(res.headers.getSetCookie()).toEqual(["a=1", "b=2"])
  })

  test("cookies attach even when the handler returns its own Response", async () => {
    const app = new Ma().get("/", (c) => {
      c.setCookie("k", "v")
      return new Response("custom")
    })
    expect((await app.handle(req("/"))).headers.get("set-cookie")).toBe("k=v")
  })
})
