import { describe, expect, test } from "bun:test"
import { Type } from "@sinclair/typebox"
import { Ma } from "../src/core/app"
import { HTTPException } from "../src/core/http-exception"
import { mc } from "../src/client/index"
import type { Equal, Expect } from "../src/types/index"

function startServer(app: Ma) {
  return Bun.serve({ port: 0, fetch: (req) => app.handle(req) })
}

// ---------------------------------------------------------------------------
// Type-level assertions
// ---------------------------------------------------------------------------

type User = { id: number; name: string; role: string }

const guardedApp = new Ma()
  .derive(() => ({ user: null as User | null }))
  .guard<{ user: User }>((c) => {
    if (!c.get("user")) throw new HTTPException(401)
  })

// After guard, context has { user: User } (not User | null)
type GuardedCtx = typeof guardedApp extends Ma<infer TCtx, infer _> ? TCtx : never
type _G1 = Expect<Equal<GuardedCtx["user"], User>>

// Multiple guards narrow cumulatively
const doubleGuarded = new Ma()
  .derive(() => ({ user: null as User | null, org: null as string | null }))
  .guard<{ user: User }>((c) => {
    if (!c.get("user")) throw new HTTPException(401)
  })
  .guard<{ org: string }>((c) => {
    if (!c.get("org")) throw new HTTPException(403)
  })

type DoubleCtx = typeof doubleGuarded extends Ma<infer TCtx, infer _> ? TCtx : never
type _G2 = Expect<Equal<DoubleCtx["user"], User>>
type _G3 = Expect<Equal<DoubleCtx["org"], string>>

// Guard preserves unrelated context keys
type _G4 = Expect<Equal<GuardedCtx extends { user: User } ? true : false, true>>

// ---------------------------------------------------------------------------
// Runtime tests
// ---------------------------------------------------------------------------

describe("type-narrowing guards — runtime behavior", () => {
  test("guard passes: handler receives narrowed context", async () => {
    const app = new Ma()
      .derive((c) => {
        const token = c.header("authorization")
        if (token === "valid") return { user: { id: 1, name: "Alice", role: "admin" } as User }
        return { user: null as User | null }
      })
      .guard<{ user: User }>((c) => {
        if (!c.get("user")) throw new HTTPException(401)
      })
      .get("/profile", {
        response: Type.Object({ id: Type.Number(), name: Type.String(), role: Type.String() }),
      }, (c) => {
        // c.get("user") is typed as User (non-null) after guard
        const user = c.get("user")
        return user
      })

    const server = startServer(app)
    const res = await fetch(`http://localhost:${server.port}/profile`, {
      headers: { authorization: "valid" },
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ id: 1, name: "Alice", role: "admin" })
    server.stop()
  })

  test("guard fails: throws HTTPException, returns error response", async () => {
    const app = new Ma()
      .derive(() => ({ user: null as User | null }))
      .guard<{ user: User }>((c) => {
        if (!c.get("user")) throw new HTTPException(401)
      })
      .get("/profile", (c) => c.json({ id: c.get("user").id }))

    const server = startServer(app)
    const res = await fetch(`http://localhost:${server.port}/profile`)
    expect(res.status).toBe(401)
    server.stop()
  })

  test("guard returns Response to short-circuit", async () => {
    const app = new Ma()
      .derive(() => ({ user: null as User | null }))
      .guard<{ user: User }>((c) => {
        if (!c.get("user")) return new Response("Unauthorized", { status: 401 })
      })
      .get("/profile", (c) => c.json({ id: c.get("user").id }))

    const server = startServer(app)
    const res = await fetch(`http://localhost:${server.port}/profile`)
    expect(res.status).toBe(401)
    expect(await res.text()).toBe("Unauthorized")
    server.stop()
  })

  test("multiple guards run in order", async () => {
    const app = new Ma()
      .derive((c) => {
        const token = c.header("authorization")
        return {
          user: token ? ({ id: 1, name: "Alice", role: "admin" } as User) : null as User | null,
          org: c.header("x-org") as string | null,
        }
      })
      .guard<{ user: User }>((c) => {
        if (!c.get("user")) throw new HTTPException(401)
      })
      .guard<{ org: string }>((c) => {
        if (!c.get("org")) throw new HTTPException(403)
      })
      .get("/dashboard", (c) => c.json({ user: c.get("user").name, org: c.get("org") }))

    const server = startServer(app)

    // No auth → 401
    const r1 = await fetch(`http://localhost:${server.port}/dashboard`)
    expect(r1.status).toBe(401)

    // Auth but no org → 403
    const r2 = await fetch(`http://localhost:${server.port}/dashboard`, {
      headers: { authorization: "valid" },
    })
    expect(r2.status).toBe(403)

    // Both → 200
    const r3 = await fetch(`http://localhost:${server.port}/dashboard`, {
      headers: { authorization: "valid", "x-org": "acme" },
    })
    expect(r3.status).toBe(200)
    expect(await r3.json()).toEqual({ user: "Alice", org: "acme" })

    server.stop()
  })

  test("guard works with typed client", async () => {
    const app = new Ma()
      .derive(() => ({ user: { id: 1, name: "Alice" } as { id: number; name: string } | null }))
      .guard<{ user: { id: number; name: string } }>((c) => {
        if (!c.get("user")) throw new HTTPException(401, { json: { message: "Unauthorized" } })
      })
      .get("/profile", {
        response: Type.Object({ id: Type.Number(), name: Type.String() }),
      }, (c) => ({ id: c.get("user").id, name: c.get("user").name }))

    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    const res = await client.profile.get()
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.data).toEqual({ id: 1, name: "Alice" })

    server.stop()
  })

  test("guard with async predicate", async () => {
    const app = new Ma()
      .derive(() => ({ role: "user" as string }))
      .guard<{ role: "admin" }>(async (c) => {
        // Simulate async check (e.g. DB lookup)
        await Promise.resolve()
        if (c.get("role") !== "admin") throw new HTTPException(403)
      })
      .get("/admin", (c) => c.json({ role: c.get("role") }))

    const server = startServer(app)
    const res = await fetch(`http://localhost:${server.port}/admin`)
    expect(res.status).toBe(403)
    server.stop()
  })

  // ---------------------------------------------------------------------------
  // Guard scoping — guards only affect routes registered after them
  // ---------------------------------------------------------------------------

  test("guard does NOT apply to routes registered before it", async () => {
    const app = new Ma()
      .derive(() => ({ user: null as User | null }))
      .get("/public", (c) => c.json({ open: true }))       // registered BEFORE guard
      .guard<{ user: User }>((c) => {
        if (!c.get("user")) throw new HTTPException(401)
      })
      .get("/private", (c) => c.json({ secret: true }))     // registered AFTER guard

    const client = mc(app)

    // /public should be accessible — guard was registered after it
    const pub = await client.public.get()
    expect(pub.ok).toBe(true)
    expect(pub.data).toEqual({ open: true })

    // /private should be blocked — guard applies
    const priv = await client.private.get()
    expect(priv.ok).toBe(false)
    expect(priv.status).toBe(401)
  })

  test("guard scoping works with groups", async () => {
    const app = new Ma()
      .derive((c) => ({
        user: c.header("authorization") === "valid"
          ? ({ id: 1, name: "Alice", role: "admin" } as User)
          : null as User | null,
      }))
      .get("/public", (c) => c.json({ open: true }))
      .guard<{ user: User }>((c) => {
        if (!c.get("user")) throw new HTTPException(401)
      })
      .group("/api", (g) => g
        .get("/me", (c) => c.json({ name: c.get("user")!.name }))
      )

    const client = mc(app)

    // /public — no guard
    const pub = await client.public.get()
    expect(pub.ok).toBe(true)

    // /api/me without auth — guard applies (inherited by group)
    const noAuth = await client.api.me.get()
    expect(noAuth.ok).toBe(false)
    expect(noAuth.status).toBe(401)

    // /api/me with auth — passes guard
    const withAuth = await client.api.me.get({ headers: { authorization: "valid" } })
    expect(withAuth.ok).toBe(true)
    expect(withAuth.data).toEqual({ name: "Alice" })
  })

  test("multiple guards scope independently", async () => {
    const app = new Ma()
      .derive(() => ({
        user: null as User | null,
        org: "acme" as string | null,
      }))
      .get("/level0", (c) => c.json({ ok: true }))          // no guards
      .guard<{ user: User }>((c) => {
        if (!c.get("user")) throw new HTTPException(401)
      })
      .get("/level1", (c) => c.json({ ok: true }))          // auth guard only
      .guard<{ org: string }>((c) => {
        if (!c.get("org")) throw new HTTPException(403)
      })
      .get("/level2", (c) => c.json({ ok: true }))          // auth + org guards

    const client = mc(app)

    // /level0 — no guards, accessible
    expect((await client.level0.get()).ok).toBe(true)

    // /level1 — auth guard, blocked (user is null)
    expect((await client.level1.get()).status).toBe(401)

    // /level2 — auth + org guards, blocked by auth first
    expect((await client.level2.get()).status).toBe(401)
  })
})
