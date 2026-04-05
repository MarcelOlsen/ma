/**
 * Example 3 — Typed RPC client.
 *
 * Demonstrates:
 *   - mc<typeof app>(baseUrl) constructs a fully typed client
 *   - client["/users/:id"].$get({ params: { id: "1" } }) is typed end-to-end
 *   - res.json() returns the response schema's static type, not `unknown`
 *   - Plain returns on the server — mc picks up the types automatically
 *   - Wrong path or missing args → compile-time error
 *
 * Run: bun run examples/client.ts
 */

import { Ma, HTTPException, mc } from "../src"
import { serve } from "../src/adapters/bun"
import { Type } from "@sinclair/typebox"

// ---------------------------------------------------------------------------
// 1. Shared app definition
//    In a real project this lives in server.ts and is imported by both the
//    server entrypoint and the client.
// ---------------------------------------------------------------------------

const app = new Ma()
    .derive(() => ({
        db: {
            users: [
                { id: 1, name: "Alice", email: "alice@example.com" },
                { id: 2, name: "Bob", email: "bob@example.com" },
            ],
        },
    }))
    .get(
        "/users",
        {
            query: Type.Object({ name: Type.Optional(Type.String()) }),
            response: Type.Array(
                Type.Object({ id: Type.Number(), name: Type.String(), email: Type.String() }),
            ),
        },
        (c) => {
            const filter = c.query.name?.toLowerCase()
            let users = c.get("db").users
            if (filter) users = users.filter((u) => u.name.toLowerCase().includes(filter))
            return users  // plain array → JSON
        },
    )
    .get(
        "/users/:id",
        {
            params: Type.Object({ id: Type.String() }),
            response: Type.Object({ id: Type.Number(), name: Type.String(), email: Type.String() }),
        },
        (c) => {
            const user = c.get("db").users.find((u) => u.id === Number(c.params.id))
            if (!user) throw new HTTPException(404, { message: "User not found" })
            return user  // plain object → JSON
        },
    )
    .post(
        "/users",
        {
            body: Type.Object({
                name: Type.String({ minLength: 1 }),
                email: Type.String({ minLength: 1 }),
            }),
            response: Type.Object({ id: Type.Number(), name: Type.String(), email: Type.String() }),
        },
        (c) => {
            const newUser = { id: c.get("db").users.length + 1, ...c.body }
            c.get("db").users.push(newUser)
            return newUser  // plain object → JSON
        },
    )

// ---------------------------------------------------------------------------
// 2. Start server
// ---------------------------------------------------------------------------

const server = serve(app, { port: 4002 })
console.log(`server on http://localhost:${server.port}`)

// ---------------------------------------------------------------------------
// 3. Build the typed client and make requests
// ---------------------------------------------------------------------------

const client = mc<typeof app>(`http://localhost:${server.port}`)

// GET /users — res.json() typed as { id: number; name: string; email: string }[]
const listRes = await client.users.get()
const users = await listRes.json()
console.log("GET /users →", users)

// GET /users/:id — id required by the type
const oneRes = await client.users[":id"].get({ id: "1" })
const user = await oneRes.json()
console.log("GET /users/:id →", user)

// POST /users — body typed from the body schema
const createRes = await client.users.post({ body: { name: "Carol", email: "carol@example.com" } })
const created = await createRes.json()
console.log("POST /users →", created)

server.stop()

// ---------------------------------------------------------------------------
// TYPE INFERENCE — extract request/response types from the client
// ---------------------------------------------------------------------------

// Hover over these to see the inferred types:
// InferOutput<typeof client["users"][":id"]["get"]>  → { id: number; name: string; email: string }
// InferInput<typeof client["users"]["get"]>          → { query?: { name?: string } } | undefined
// InferInput<typeof client["users"]["post"]>         → { body: { name: string; email: string } }

// ---------------------------------------------------------------------------
// TYPE SAFETY PROOF — uncomment to see the TS error
// ---------------------------------------------------------------------------

// type _E1 = typeof client["nope"]
// → TS error: "nope" does not exist on the client type

// await client.users[":id"].get({ notId: "1" })
// → TS error: 'notId' does not exist in type '{ id: string }'
