/**
 * Example — Type-narrowing guards with scoping.
 *
 * Demonstrates:
 *   - `.guard<TNarrow>()` narrows context types for downstream handlers only
 *   - Routes registered BEFORE the guard are unaffected (both types and runtime)
 *   - Guards compose — multiple guards narrow cumulatively
 *   - Guards inherit into groups
 *
 * Run: bun run examples/guard.ts
 */

import { Ma, HTTPException, mc } from "../src"
import { Type } from "@sinclair/typebox"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type User = { id: number; name: string; role: "admin" | "user" }

function getUserFromToken(token: string | null): User | null {
  if (token === "alice-token") return { id: 1, name: "Alice", role: "admin" }
  if (token === "bob-token") return { id: 2, name: "Bob", role: "user" }
  return null
}

// ---------------------------------------------------------------------------
// App with scoped guards
// ---------------------------------------------------------------------------

const app = new Ma()
  .derive((c) => ({
    user: getUserFromToken(c.header("authorization")),
  }))

  // Public routes — registered BEFORE guard, unaffected
  .get("/health", (c) => c.json({ status: "ok" }))
  .get("/public", (c) => c.json({ message: "anyone" }))

  // Auth guard — only routes after this are protected
  .guard<{ user: User }>((c) => {
    if (!c.get("user"))
      throw new HTTPException(401, { json: { error: "unauthorized" } })
  })

  // Protected routes — guard narrowed user to non-null
  .get("/me", (c) => c.json({
    id: c.get("user").id,
    name: c.get("user").name,
  }))

  // Guards inherit into groups
  .group("/admin", (g) => g
    // Additional guard within group — stacks on top of auth guard
    .guard<{ user: User & { role: "admin" } }>((c) => {
      if (c.get("user").role !== "admin")
        throw new HTTPException(403, { json: { error: "admin required" } })
    })
    .get("/stats", (c) => c.json({ admin: c.get("user").name }))
  )

// ---------------------------------------------------------------------------
// Test with mc(app) — no server needed
// ---------------------------------------------------------------------------

const client = mc(app)
const authedAlice = mc(app, { headers: { authorization: "alice-token" } })
const authedBob = mc(app, { headers: { authorization: "bob-token" } })

// Public routes — no auth needed
const health = await client.health.get()
console.log("/health →", health.status, health.data)

// Protected route — no token → 401
const noAuth = await client.me.get()
console.log("/me (no auth) →", noAuth.status)

// Protected route — with token → 200
const me = await authedAlice.me.get()
console.log("/me (Alice) →", me.status, me.data)

// Admin route — Bob (user role) → 403
const bobAdmin = await authedBob.admin.stats.get()
console.log("/admin/stats (Bob) →", bobAdmin.status, bobAdmin.data)

// Admin route — Alice (admin role) → 200
const aliceAdmin = await authedAlice.admin.stats.get()
console.log("/admin/stats (Alice) →", aliceAdmin.status, aliceAdmin.data)
