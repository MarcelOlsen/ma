import { describe, expect, test } from "bun:test"
import { Type } from "@sinclair/typebox"
import { Ma } from "../src/core/app"

describe("notFound()", () => {
  test("default 404 when no handler is registered", async () => {
    const app = new Ma().get("/hello", (c) => c.json({}))
    const res = await app.handle(new Request("http://localhost/nope"))
    expect(res.status).toBe(404)
  })

  test("custom notFound handler runs when no route matches", async () => {
    const app = new Ma()
      .get("/hello", (c) => c.json({}))
      .notFound((c) => c.json({ error: "not found", path: c.path }, { status: 404 }))

    const res = await app.handle(new Request("http://localhost/nope"))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: "not found", path: "/nope" })
  })

  test("notFound handler sees derive context", async () => {
    const app = new Ma()
      .derive(() => ({ tag: "test" }))
      .notFound((c) => c.json({ tag: c.get("tag") }, { status: 404 }))

    const res = await app.handle(new Request("http://localhost/missing"))
    expect(await res.json()).toEqual({ tag: "test" })
  })
})

describe("decorate()", () => {
  test("decorated value is accessible in handlers via c.get()", async () => {
    const app = new Ma()
      .decorate("version", "1.0.0")
      .get("/info", (c) => c.json({ v: c.get("version") }))

    const res = await app.handle(new Request("http://localhost/info"))
    expect(await res.json()).toEqual({ v: "1.0.0" })
  })

  test("decorated value is accessible in derive functions", async () => {
    const db = { query: () => [] }
    const app = new Ma()
      .decorate("db", db)
      .derive((c) => ({ hasDb: c.get("db") !== null }))
      .get("/check", (c) => c.json({ hasDb: c.get("hasDb") }))

    const res = await app.handle(new Request("http://localhost/check"))
    expect(await res.json()).toEqual({ hasDb: true })
  })

  test("multiple decorations chain", async () => {
    const app = new Ma()
      .decorate("a", 1)
      .decorate("b", 2)
      .get("/sum", (c) => c.json({ sum: c.get("a") + c.get("b") }))

    const res = await app.handle(new Request("http://localhost/sum"))
    expect(await res.json()).toEqual({ sum: 3 })
  })

  test("decorate is zero-cost — same reference each request", async () => {
    const obj = { count: 0 }
    const seen: unknown[] = []

    const app = new Ma()
      .decorate("store", obj)
      .get("/check", (c) => { seen.push(c.get("store")); return c.json({}) })

    await app.handle(new Request("http://localhost/check"))
    await app.handle(new Request("http://localhost/check"))
    expect(seen[0]).toBe(seen[1])  // same object reference — not cloned per request
  })
})

describe("group()", () => {
  test("routes are prefixed with the group path", async () => {
    const app = new Ma()
      .group("/api", (g) =>
        g
          .get("/users", (c) => c.json({ route: "GET /api/users" }))
          .post("/users", (c) => c.json({ route: "POST /api/users" })),
      )

    const get = await app.handle(new Request("http://localhost/api/users"))
    expect(await get.json()).toEqual({ route: "GET /api/users" })

    const post = await app.handle(new Request("http://localhost/api/users", { method: "POST" }))
    expect(await post.json()).toEqual({ route: "POST /api/users" })
  })

  test("routes outside the group are unaffected", async () => {
    const app = new Ma()
      .get("/health", (c) => c.json({ ok: true }))
      .group("/v1", (g) => g.get("/ping", (c) => c.json({ pong: true })))

    const health = await app.handle(new Request("http://localhost/health"))
    expect(await health.json()).toEqual({ ok: true })

    const ping = await app.handle(new Request("http://localhost/v1/ping"))
    expect(await ping.json()).toEqual({ pong: true })

    const miss = await app.handle(new Request("http://localhost/ping"))
    expect(miss.status).toBe(404)
  })

  test("group routes inherit parent derive context", async () => {
    const app = new Ma()
      .derive(() => ({ user: "alice" }))
      .group("/api", (g) =>
        g.get("/me", (c) => c.json({ user: c.get("user") })),
      )

    const res = await app.handle(new Request("http://localhost/api/me"))
    expect(await res.json()).toEqual({ user: "alice" })
  })

  test("group routes inherit parent decorate context", async () => {
    const app = new Ma()
      .decorate("config", { debug: true })
      .group("/internal", (g) =>
        g.get("/debug", (c) => c.json({ debug: c.get("config").debug })),
      )

    const res = await app.handle(new Request("http://localhost/internal/debug"))
    expect(await res.json()).toEqual({ debug: true })
  })

  test("nested groups compose correctly", async () => {
    const app = new Ma()
      .group("/api", (g) =>
        g.group("/v1", (v1) =>
          v1.get("/items", (c) => c.json({ version: 1 })),
        ),
      )

    const ok = await app.handle(new Request("http://localhost/api/v1/items"))
    expect(await ok.json()).toEqual({ version: 1 })

    const miss = await app.handle(new Request("http://localhost/v1/items"))
    expect(miss.status).toBe(404)
  })

  test("group with path params works end-to-end", async () => {
    const app = new Ma()
      .group("/users", (g) =>
        g.get("/:id", {
          params: Type.Object({ id: Type.String() }),
          response: Type.Object({ id: Type.String() }),
        }, (c) => c.json({ id: c.params.id })),
      )

    const res = await app.handle(new Request("http://localhost/users/42"))
    expect(await res.json()).toEqual({ id: "42" })
  })

  test("route map is correctly typed for the RPC client", () => {
    const app = new Ma()
      .group("/api", (g) =>
        g.get("/ping", {
          response: Type.Object({ pong: Type.Boolean() }),
        }, (c) => c.json({ pong: true })),
      )

    // Compile-time check: route must exist under prefixed key, not parent key
    type Routes = typeof app["_routes"]
    type _HasPrefixed = Routes["GET /api/ping"]["output"]  // must resolve, not be never
    const _proof: _HasPrefixed = { pong: true }
    expect(_proof.pong).toBe(true)
  })
})

describe("per-route hooks", () => {
  test("onBeforeHandle hook runs only for its route", async () => {
    const log: string[] = []

    const app = new Ma()
      .get("/public", (c) => c.json({ access: "public" }))
      .get("/private", {
        hooks: {
          onBeforeHandle: [() => { log.push("guard ran") }],
        },
      }, (c) => c.json({ access: "private" }))

    await app.handle(new Request("http://localhost/public"))
    expect(log).toEqual([])

    await app.handle(new Request("http://localhost/private"))
    expect(log).toEqual(["guard ran"])
  })

  test("per-route hook can short-circuit with a response", async () => {
    const app = new Ma()
      .get("/admin", {
        hooks: {
          onBeforeHandle: [(c) => {
            if (!c.header("x-admin")) return new Response("Forbidden", { status: 403 })
          }],
        },
      }, (c) => c.json({ ok: true }))

    const denied = await app.handle(new Request("http://localhost/admin"))
    expect(denied.status).toBe(403)

    const allowed = await app.handle(
      new Request("http://localhost/admin", { headers: { "x-admin": "1" } }),
    )
    expect(allowed.status).toBe(200)
  })

  test("per-route hooks run after global hooks", async () => {
    const order: string[] = []

    const app = new Ma()
      .onBeforeHandle(() => { order.push("global") })
      .get("/test", {
        hooks: { onBeforeHandle: [() => { order.push("route") }] },
      }, (c) => c.json({}))

    await app.handle(new Request("http://localhost/test"))
    expect(order).toEqual(["global", "route"])
  })
})

describe("form data parsing", () => {
  test("application/x-www-form-urlencoded body is parsed", async () => {
    let received: unknown = null
    const app = new Ma()
      .post("/submit", (c) => { received = c.body; return c.json({ ok: true }) })

    const body = new URLSearchParams({ name: "Alice", age: "30" })
    const res = await app.handle(new Request("http://localhost/submit", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    }))

    expect(res.status).toBe(200)
    expect(received).toEqual({ name: "Alice", age: "30" })
  })

  test("multipart/form-data body is parsed", async () => {
    let received: unknown = null
    const app = new Ma()
      .post("/upload", (c) => { received = c.body; return c.json({ ok: true }) })

    const fd = new FormData()
    fd.append("title", "My file")
    fd.append("note", "hello")

    await app.handle(new Request("http://localhost/upload", {
      method: "POST",
      body: fd,
    }))

    expect((received as Record<string, unknown>)["title"]).toBe("My file")
    expect((received as Record<string, unknown>)["note"]).toBe("hello")
  })

  test("repeated form field becomes an array", async () => {
    let received: unknown = null
    const app = new Ma()
      .post("/tags", (c) => { received = c.body; return c.json({}) })

    const res = await app.handle(new Request("http://localhost/tags", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "tag=a&tag=b&tag=c",
    }))

    expect(res.status).toBe(200)
    expect((received as Record<string, unknown>)["tag"]).toEqual(["a", "b", "c"])
  })
})

describe("cookies", () => {
  test("c.cookie() reads an incoming request cookie", async () => {
    const app = new Ma()
      .get("/me", (c) => c.json({ session: c.cookie("session") }))

    const res = await app.handle(
      new Request("http://localhost/me", { headers: { cookie: "session=abc123" } }),
    )
    expect(await res.json()).toEqual({ session: "abc123" })
  })

  test("c.cookie() returns undefined for missing cookie", async () => {
    const app = new Ma()
      .get("/me", (c) => c.json({ val: c.cookie("missing") ?? null }))

    const res = await app.handle(new Request("http://localhost/me"))
    expect(await res.json()).toEqual({ val: null })
  })

  test("c.setCookie() appends Set-Cookie header to response", async () => {
    const app = new Ma()
      .post("/login", (c) => {
        c.setCookie("session", "tok123", { httpOnly: true, path: "/" })
        return c.json({ ok: true })
      })

    const res = await app.handle(new Request("http://localhost/login", { method: "POST" }))
    const sc = res.headers.get("set-cookie")
    expect(sc).toContain("session=tok123")
    expect(sc).toContain("HttpOnly")
  })

  test("multiple setCookie() calls produce multiple Set-Cookie headers", async () => {
    const app = new Ma()
      .get("/set", (c) => {
        c.setCookie("a", "1")
        c.setCookie("b", "2")
        return c.json({})
      })

    const res = await app.handle(new Request("http://localhost/set"))
    // getSetCookie returns all Set-Cookie values as an array
    const cookies = res.headers.getSetCookie?.() ?? [res.headers.get("set-cookie") ?? ""]
    expect(cookies.some((v) => v.includes("a=1"))).toBe(true)
    expect(cookies.some((v) => v.includes("b=2"))).toBe(true)
  })

  test("setCookie() serializes options correctly", async () => {
    const app = new Ma()
      .get("/set", (c) => {
        c.setCookie("tok", "xyz", {
          maxAge: 3600,
          secure: true,
          httpOnly: true,
          sameSite: "lax",
          path: "/api",
        })
        return c.json({})
      })

    const res = await app.handle(new Request("http://localhost/set"))
    const sc = res.headers.get("set-cookie") ?? ""
    expect(sc).toContain("Max-Age=3600")
    expect(sc).toContain("Secure")
    expect(sc).toContain("HttpOnly")
    expect(sc).toContain("SameSite=Lax")
    expect(sc).toContain("Path=/api")
  })

  test("cookie round-trip — set then read on next request", async () => {
    const app = new Ma()
      .post("/login", (c) => {
        c.setCookie("session", "user42")
        return c.json({ ok: true })
      })
      .get("/profile", (c) => c.json({ session: c.cookie("session") }))

    await app.handle(new Request("http://localhost/login", { method: "POST" }))

    // Simulate browser sending the cookie back
    const profile = await app.handle(
      new Request("http://localhost/profile", { headers: { cookie: "session=user42" } }),
    )
    expect(await profile.json()).toEqual({ session: "user42" })
  })
})
