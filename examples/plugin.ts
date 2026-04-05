/**
 * Example — Plugin composition with .use().
 *
 * Demonstrates:
 *   - Defining reusable plugins as plain functions
 *   - Plugins can add derives, guards, decorations, and routes
 *   - Plugins compose via chained .use() calls
 *   - Full type propagation — context types flow through plugins
 *
 * Run: bun run examples/plugin.ts
 */

import { Ma, HTTPException, mc } from "../src"
import { Type } from "@sinclair/typebox"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type User = { id: number; name: string; role: "admin" | "user" }

// ---------------------------------------------------------------------------
// Reusable plugins — plain functions, no special wrapper needed
// ---------------------------------------------------------------------------

/** Adds request timing to context. */
function timing<T extends Record<string, unknown>, R extends Record<string, unknown>>(app: Ma<T, R>) {
  return app.derive(() => ({ requestedAt: Date.now() }))
}

/** Parses auth header, adds user to context, and guards. */
function auth<T extends Record<string, unknown>, R extends Record<string, unknown>>(app: Ma<T, R>) {
  return app
    .derive((c) => {
      const token = c.header("authorization")
      const users: Record<string, User> = {
        "alice": { id: 1, name: "Alice", role: "admin" },
        "bob": { id: 2, name: "Bob", role: "user" },
      }
      return { user: (token ? users[token] : null) as User | null }
    })
    .guard<{ user: User }>((c) => {
      if (!c.get("user"))
        throw new HTTPException(401, { json: { error: "unauthorized" } })
    })
}

/** Adds an admin-only guard. Must come after auth. */
function adminOnly<T extends { user: User } & Record<string, unknown>, R extends Record<string, unknown>>(app: Ma<T, R>) {
  return app.guard<{ user: User & { role: "admin" } }>((c) => {
    if (c.get("user").role !== "admin")
      throw new HTTPException(403, { json: { error: "admin required" } })
  })
}

// ---------------------------------------------------------------------------
// App — compose plugins
// ---------------------------------------------------------------------------

const app = new Ma()
  .use(timing)
  .get("/health", (c) => c.json({ status: "ok", ts: c.get("requestedAt") }))

  .use(auth)
  .get("/me", (c) => c.json({
    id: c.get("user").id,
    name: c.get("user").name,
  }))

  .use(adminOnly)
  .get("/admin/stats", (c) => c.json({
    admin: c.get("user").name,
    role: c.get("user").role, // narrowed to "admin"
  }))

// ---------------------------------------------------------------------------
// Test
// ---------------------------------------------------------------------------

const client = mc(app)
const alice = mc(app, { headers: { authorization: "alice" } })
const bob = mc(app, { headers: { authorization: "bob" } })

// Public
console.log("health →", (await client.health.get()).data)

// Auth required
console.log("no auth →", (await client.me.get()).status)
console.log("alice /me →", (await alice.me.get()).data)
console.log("bob /me →", (await bob.me.get()).data)

// Admin only
console.log("bob /admin →", (await bob.admin.stats.get()).status, (await bob.admin.stats.get()).data)
console.log("alice /admin →", (await alice.admin.stats.get()).data)
