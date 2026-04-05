/**
 * Example — Test client (no server needed).
 *
 * Demonstrates:
 *   - mc(app) instead of mc<typeof app>("http://localhost:...")
 *   - Same typed API, calls app.handle() directly
 *   - Types are inferred from the app — no generic annotation needed
 *   - Works with all features: params, body, query, headers, errors
 *
 * Run: bun run examples/test-client.ts
 */

import { Ma, HTTPException, mc } from "../src"
import { Type } from "@sinclair/typebox"

// ---------------------------------------------------------------------------
// 1. Define app — no server needed
// ---------------------------------------------------------------------------

const app = new Ma()
  .derive((c) => ({
    user: c.header("authorization") === "Bearer secret" ? "Alice" : null,
  }))
  .get("/public", (c) => c.json({ message: "hello" }))
  .get("/me", (c) => {
    if (!c.get("user")) throw new HTTPException(401, { json: { error: "unauthorized" } })
    return c.json({ name: c.get("user") })
  })
  .post("/items", {
    body: Type.Object({ name: Type.String() }),
    response: Type.Object({ id: Type.Number(), name: Type.String() }),
    errors: { 409: Type.Object({ message: Type.String() }) },
  }, (c) => {
    if (c.body.name === "duplicate")
      throw new HTTPException(409, { json: { message: "already exists" } })
    return { id: 1, name: c.body.name }
  })

// ---------------------------------------------------------------------------
// 2. Create test client — no Bun.serve(), no port, no cleanup
// ---------------------------------------------------------------------------

const client = mc(app) // types inferred, no <typeof app> needed

// --- Public route ---
const pub = await client.public.get()
console.log("public →", pub.data)

// --- Auth with default headers ---
const authed = mc(app, { headers: { authorization: "Bearer secret" } })
const me = await authed.me.get()
console.log("me →", me.data)

// --- Typed error ---
const dupe = await authed.items.post({ body: { name: "duplicate" } })
if (!dupe.ok && dupe.status === 409) {
  console.log("conflict →", dupe.data.message)
}

// --- Success ---
const created = await authed.items.post({ body: { name: "Widget" } })
if (created.ok) {
  console.log("created →", created.data)
}

console.log("\nAll done — no server started, no cleanup needed!")
