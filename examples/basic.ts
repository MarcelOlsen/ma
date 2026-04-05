/**
 * Example 1 — Basic CRUD with type-safe schemas.
 *
 * Demonstrates:
 *   - Return plain values — Ma maps them to responses automatically
 *   - TypeBox schemas type c.params / c.body / c.query and pin the RPC output
 *   - HTTPException for clean error short-circuiting
 *   - .derive() propagates typed context to all downstream handlers
 *
 * Run: bun run examples/basic.ts
 * Test: curl http://localhost:4000/users/1
 */

import { Ma, HTTPException, mc, type InferOutput } from "../src";
import { serve } from "../src/adapters/bun";
import { Type } from "@sinclair/typebox";

// ---------------------------------------------------------------------------
// 1. Derive typed context — every handler downstream sees `db`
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

    // -------------------------------------------------------------------------
    // 2. GET /users — plain array return, response schema pins the RPC output type
    // -------------------------------------------------------------------------

    .get(
        "/users",
        {
            query: Type.Object({
                name: Type.Optional(Type.String()),
            }),
            response: Type.Array(
                Type.Object({
                    id: Type.Number(),
                    name: Type.String(),
                    email: Type.String(),
                }),
            ),
        },
        (c) => {
            //  c.query.name  →  string | undefined   (typed from query schema)
            const filter = c.query.name?.toLowerCase();
            let users = c.get("db").users;

            if (filter) {
                users = users.filter((u) =>
                    u.name.toLowerCase().includes(filter),
                );
            }

            return users; // plain array → JSON response automatically
        },
    )

    // -------------------------------------------------------------------------
    // 3. GET /users/:id — throw HTTPException instead of returning fake data
    // -------------------------------------------------------------------------

    .get(
        "/users/:id",
        {
            params: Type.Object({ id: Type.String() }),
            response: Type.Object({
                id: Type.Number(),
                name: Type.String(),
                email: Type.String(),
            }),
        },
        (c) => {
            //  c.params.id  →  string   (typed from params schema)
            const user = c
                .get("db")
                .users.find((u) => u.id === Number(c.params.id));

            if (!user)
                throw new HTTPException(404, { message: "User not found" });

            return user; // plain object → JSON response automatically
        },
    )

    // -------------------------------------------------------------------------
    // 4. POST /users — body schema validates + types the request body
    // -------------------------------------------------------------------------

    .post(
        "/users",
        {
            body: Type.Object({
                name: Type.String({ minLength: 1 }),
                email: Type.String({ minLength: 1 }),
            }),
            response: Type.Object({
                id: Type.Number(),
                name: Type.String(),
                email: Type.String(),
            }),
        },
        (c) => {
            //  c.body.name   →  string   (typed from body schema)
            //  c.body.email  →  string
            const newUser = {
                id: c.get("db").users.length + 1,
                name: c.body.name,
                email: c.body.email,
            };

            c.get("db").users.push(newUser);
            return newUser; // plain object → JSON response automatically
        },
    );

// ---------------------------------------------------------------------------
// 5. Start server
// ---------------------------------------------------------------------------

const server = serve(app, { port: 4000 });
console.log(`listening on http://localhost:${server.port}`);

// ---------------------------------------------------------------------------
// TYPE SAFETY PROOF — InferOutput / InferInput extract types from the client
// ---------------------------------------------------------------------------

const client = mc<typeof app>("http://localhost:4000");

// Hover over these to see the inferred types:
// InferOutput<typeof client["users"][":id"]["get"]>  → { id: number; name: string; email: string }
// InferOutput<typeof client["users"]["post"]>        → { id: number; name: string; email: string }

// @ts-expect-error — 'age' does not exist on the user output type
type _Proof1 = InferOutput<(typeof client)["users"][":id"]["get"]>["age"];

// @ts-expect-error — "nope" does not exist on the client
type _Proof2 = (typeof client)["nope"];
