/**
 * Example — Client headers.
 *
 * Demonstrates:
 *   - Default headers via mc() options (e.g. auth tokens)
 *   - Per-request headers that override defaults
 *   - Headers alongside params, body, and query
 *
 * Run: bun run examples/client-headers.ts
 */

import { Ma, HTTPException, mc } from "../src"
import { serve } from "../src/adapters/bun"
import { Type } from "@sinclair/typebox"

// ---------------------------------------------------------------------------
// 1. Server — echoes auth state
// ---------------------------------------------------------------------------

const app = new Ma()
  .derive((c) => ({
    token: c.header("authorization")?.replace("Bearer ", "") ?? null,
  }))
  .get("/public", (c) => c.json({ message: "anyone can see this" }))
  .get("/me", (c) => {
    if (!c.get("token")) throw new HTTPException(401)
    return c.json({ user: "Alice", token: c.get("token") })
  })
  .post("/items", {
    body: Type.Object({ name: Type.String() }),
  }, (c) => {
    if (!c.get("token")) throw new HTTPException(401)
    return c.json({ id: 1, name: c.body.name, createdBy: c.get("token") })
  })

const server = serve(app, { port: 4007 })
console.log(`server on http://localhost:${server.port}`)

// ---------------------------------------------------------------------------
// 2. Client with default auth header
// ---------------------------------------------------------------------------

const client = mc<typeof app>(`http://localhost:${server.port}`, {
  headers: { authorization: "Bearer my-secret-token" },
})

// Default header sent automatically
const me = await client.me.get()
console.log("GET /me →", me.data)

// Works for POST too — headers + body
const item = await client.items.post({ body: { name: "Widget" } })
console.log("POST /items →", item.data)

// Per-request header overrides default
const override = await client.me.get({
  headers: { authorization: "Bearer other-token" },
})
console.log("GET /me (override) →", override.data)

// No-auth client — public works, /me fails
const noAuth = mc<typeof app>(`http://localhost:${server.port}`)
const pub = await noAuth.public.get()
console.log("GET /public →", pub.data)

const fail = await noAuth.me.get()
console.log("GET /me (no auth) →", fail.status)

server.stop()
