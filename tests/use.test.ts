import { describe, expect, test } from "bun:test"
import { Type } from "@sinclair/typebox"
import { Ma } from "../src/core/app"
import { HTTPException } from "../src/core/http-exception"
import { mc } from "../src/client/index"
import type { Equal, Expect } from "../src/types/index"

type User = { id: number; name: string }

// ---------------------------------------------------------------------------
// Reusable plugins
// ---------------------------------------------------------------------------

/** Plugin: adds auth derive + guard. Requires nothing on the context. */
function withAuth<TCtx extends Record<string, unknown>, TRoutes extends Record<string, unknown>>(
  app: Ma<TCtx, TRoutes>,
) {
  return app
    .derive((c) => ({
      user: c.header("authorization") === "valid"
        ? ({ id: 1, name: "Alice" } as User)
        : null as User | null,
    }))
    .guard<{ user: User }>((c) => {
      if (!c.get("user")) throw new HTTPException(401)
    })
}

/** Plugin: adds a health check route. */
function withHealth<TCtx extends Record<string, unknown>, TRoutes extends Record<string, unknown>>(
  app: Ma<TCtx, TRoutes>,
) {
  return app.get("/health", (c) => c.json({ status: "ok" }))
}

/** Plugin: adds static version decoration. */
function withVersion<TCtx extends Record<string, unknown>, TRoutes extends Record<string, unknown>>(
  app: Ma<TCtx, TRoutes>,
) {
  return app.decorate("version", "2.0.0")
}

// ---------------------------------------------------------------------------
// Type assertions
// ---------------------------------------------------------------------------

const typedApp = new Ma().use(withAuth)
type AuthCtx = typeof typedApp extends Ma<infer C, infer _> ? C : never
type _U1 = Expect<Equal<AuthCtx["user"], User>>

const versionedApp = new Ma().use(withVersion)
type VersionCtx = typeof versionedApp extends Ma<infer C, infer _> ? C : never
type _U2 = Expect<Equal<VersionCtx["version"], string>>

// ---------------------------------------------------------------------------
// Runtime tests
// ---------------------------------------------------------------------------

describe(".use() plugin composition", () => {
  test("plugin adds derive + guard", async () => {
    const app = new Ma()
      .use(withAuth)
      .get("/me", (c) => c.json({ name: c.get("user").name }))

    const client = mc(app)

    const fail = await client.me.get()
    expect(fail.status).toBe(401)

    const ok = await client.me.get({ headers: { authorization: "valid" } })
    expect(ok.ok).toBe(true)
    expect(ok.data).toEqual({ name: "Alice" })
  })

  test("plugin adds routes", async () => {
    const app = new Ma()
      .use(withHealth)
      .get("/ping", (c) => c.json({ pong: true }))

    const client = mc(app)

    const health = await client.health.get()
    expect(health.data).toEqual({ status: "ok" })

    const ping = await client.ping.get()
    expect(ping.data).toEqual({ pong: true })
  })

  test("plugins compose — chain multiple .use() calls", async () => {
    const app = new Ma()
      .use(withVersion)
      .use(withHealth)
      .get("/info", (c) => c.json({ version: c.get("version") }))

    const client = mc(app)

    expect((await client.health.get()).data).toEqual({ status: "ok" })
    expect((await client.info.get()).data).toEqual({ version: "2.0.0" })
  })

  test("plugin with inline function", async () => {
    const app = new Ma()
      .use((app) => app.decorate("env", "test"))
      .get("/env", (c) => c.json({ env: c.get("env") }))

    const client = mc(app)
    expect((await client.env.get()).data).toEqual({ env: "test" })
  })

  test("auth plugin + routes compose cleanly", async () => {
    const app = new Ma()
      .use(withHealth)                              // public
      .use(withAuth)                                // auth from here
      .get("/dashboard", (c) => c.json({
        user: c.get("user").name,
      }))

    const client = mc(app)

    // Health is public (registered before guard via plugin order)
    expect((await client.health.get()).ok).toBe(true)

    // Dashboard needs auth
    expect((await client.dashboard.get()).status).toBe(401)
    expect((await client.dashboard.get({ headers: { authorization: "valid" } })).data)
      .toEqual({ user: "Alice" })
  })
})
