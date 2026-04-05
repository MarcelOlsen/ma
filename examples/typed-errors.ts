/**
 * Example — Typed errors.
 *
 * Demonstrates:
 *   - Declaring `errors: { [status]: Schema }` on a route
 *   - Throwing HTTPException with `json:` to send a typed error payload
 *   - The client returning a discriminated union: { ok: true; data: T } | { ok: false; status: 404; data: E }
 *   - Narrowing by `res.ok` and `res.status` for full type safety
 *
 * Run: bun run examples/typed-errors.ts
 */

import { Ma, HTTPException, mc } from "../src"
import { serve } from "../src/adapters/bun"
import { Type } from "@sinclair/typebox"

// ---------------------------------------------------------------------------
// 1. App definition — routes declare their error schemas
// ---------------------------------------------------------------------------

const app = new Ma()
  .derive(() => ({
    db: {
      users: [
        { id: 1, name: "Alice", role: "admin" },
        { id: 2, name: "Bob",   role: "user"  },
      ],
    },
  }))
  .get(
    "/users/:id",
    {
      params: Type.Object({ id: Type.String() }),
      response: Type.Object({ id: Type.Number(), name: Type.String(), role: Type.String() }),
      errors: {
        404: Type.Object({ message: Type.String() }),
        403: Type.Object({ message: Type.String(), required: Type.String() }),
      },
    },
    (c) => {
      // Pretend only admin (id=1) is visible to the caller
      if (c.params.id === "99")
        throw new HTTPException(404, { json: { message: "User not found" } })
      if (c.params.id === "2")
        throw new HTTPException(403, { json: { message: "Access denied", required: "admin" } })

      const user = c.get("db").users.find((u) => u.id === Number(c.params.id))
      if (!user) throw new HTTPException(404, { json: { message: "User not found" } })
      return user
    },
  )
  .post(
    "/users",
    {
      body: Type.Object({
        name: Type.String({ minLength: 1 }),
        role: Type.Union([Type.Literal("admin"), Type.Literal("user")]),
      }),
      response: Type.Object({ id: Type.Number(), name: Type.String(), role: Type.String() }),
      errors: {
        409: Type.Object({ message: Type.String(), existing: Type.Number() }),
      },
    },
    (c) => {
      const existing = c.get("db").users.find((u) => u.name === c.body.name)
      if (existing)
        throw new HTTPException(409, { json: { message: "Name already taken", existing: existing.id } })

      const newUser = { id: c.get("db").users.length + 1, ...c.body }
      c.get("db").users.push(newUser)
      return newUser
    },
  )

// ---------------------------------------------------------------------------
// 2. Start server
// ---------------------------------------------------------------------------

const server = serve(app, { port: 4005 })
console.log(`server on http://localhost:${server.port}`)

// ---------------------------------------------------------------------------
// 3. Typed client — discriminated union on error routes
// ---------------------------------------------------------------------------

const client = mc<typeof app>(`http://localhost:${server.port}`)

// --- Success path ---
const successRes = await client.users[":id"].get({ id: "1" })
if (successRes.ok) {
  // TypeScript knows: data is { id: number; name: string; role: string }
  console.log("GET /users/1 →", successRes.data)
}

// --- 404 path ---
const notFoundRes = await client.users[":id"].get({ id: "99" })
if (!notFoundRes.ok && notFoundRes.status === 404) {
  // TypeScript knows: data is { message: string }
  console.log("GET /users/99 → 404:", notFoundRes.data.message)
}

// --- 403 path ---
const forbiddenRes = await client.users[":id"].get({ id: "2" })
if (!forbiddenRes.ok && forbiddenRes.status === 403) {
  // TypeScript knows: data is { message: string; required: string }
  console.log("GET /users/2 → 403:", forbiddenRes.data.message, "(need:", forbiddenRes.data.required + ")")
}

// --- 409 conflict on POST ---
const dupeRes = await client.users.post({ body: { name: "Alice", role: "user" } })
if (!dupeRes.ok && dupeRes.status === 409) {
  // TypeScript knows: data is { message: string; existing: number }
  console.log("POST /users → 409:", dupeRes.data.message, "(existing id:", dupeRes.data.existing + ")")
}

server.stop()

// ---------------------------------------------------------------------------
// TYPE INFERENCE
// ---------------------------------------------------------------------------

// InferErrors<typeof client["users"][":id"]["get"]>
// → { 404: { message: string }; 403: { message: string; required: string } }

// InferOutput<typeof client["users"][":id"]["get"]>
// → { id: number; name: string; role: string }
