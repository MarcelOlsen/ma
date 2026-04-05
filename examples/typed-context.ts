/**
 * Example 2 — Layered derives, stored handlers, and type propagation.
 *
 * Demonstrates:
 *   - Chained .derive() calls accumulate context — each sees previous values
 *   - Stored handlers (assigned to variables) stay fully typed
 *   - Plain returns — no c.json() boilerplate for the happy path
 *   - HTTPException for clean error short-circuiting
 *   - c.json() still available when you need status codes or custom headers
 *
 * Run: bun run examples/typed-context.ts
 * Test:
 *   curl http://localhost:4001/me                     → 401
 *   curl -H "Authorization: Bearer admin" http://localhost:4001/me
 *   curl -H "Authorization: Bearer admin" http://localhost:4001/admin/stats
 */

import { Ma, HTTPException, type Context } from "../src";
import { serve } from "../src/adapters/bun";
import { Type } from "@sinclair/typebox";

// ---------------------------------------------------------------------------
// 1. Define the context shape for stored handlers
// ---------------------------------------------------------------------------

interface Db {
    getUser: (id: string) => {
        id: string;
        name: string;
        role: "admin" | "viewer";
    };
    getStats: () => { users: number; requests: number };
}

interface Auth {
    token: string | null;
    user: ReturnType<Db["getUser"]> | null;
}

type MaCtx = {
    db: Db;
    auth: Auth;
};

// ---------------------------------------------------------------------------
// 2. Stored handler — plain return, no c.json() needed
// ---------------------------------------------------------------------------

function getAdminStats(c: Context<MaCtx>) {
    const { user } = c.get("auth");

    if (!user || user.role !== "admin") {
        throw new HTTPException(403, { message: "Admin only" });
    }

    return c.get("db").getStats(); // plain object → JSON response
}

// ---------------------------------------------------------------------------
// 3. Build the app with layered derives
// ---------------------------------------------------------------------------

const app = new Ma()

    // Layer 1: database
    .derive((): { db: Db } => ({
        db: {
            getUser: (id) => ({
                id,
                name: id === "admin" ? "Admin" : "Guest",
                role: id === "admin" ? ("admin" as const) : ("viewer" as const),
            }),
            getStats: () => ({ users: 42, requests: 1337 }),
        },
    }))

    // Layer 2: auth — reads from layer 1's typed context
    .derive((c): { auth: Auth } => {
        const header = c.req.headers.get("authorization");
        const token = header?.replace("Bearer ", "") ?? null;
        const user = token ? c.get("db").getUser(token) : null;
        //                    ^-- typed: knows 'db' from layer 1

        return { auth: { token, user } };
    })

    // -------------------------------------------------------------------------
    // 4. Inline handler — throw for errors, return plain value for success
    // -------------------------------------------------------------------------

    .get("/me", (c) => {
        const { user } = c.get("auth");

        if (!user) throw new HTTPException(401);

        return {
            id: user.id,
            name: user.name,
            role: user.role,
        };
        // plain object → JSON, no c.json() needed
    })

    // -------------------------------------------------------------------------
    // 5. Stored handler — response schema locks the RPC output type
    // -------------------------------------------------------------------------

    .get(
        "/admin/stats",
        {
            response: Type.Object({
                users: Type.Number(),
                requests: Type.Number(),
            }),
        },
        getAdminStats,
    );

// ---------------------------------------------------------------------------
// 6. Hooks — lifecycle integration
// ---------------------------------------------------------------------------

app.onRequest((c) => {
    c.set("__start", Date.now());
}).onResponse((c) => {
    const start = c.get("__start") as number | undefined;
    if (start)
        console.log(
            `${c.req.method} ${new URL(c.req.url).pathname} — ${Date.now() - start}ms`,
        );
});

// ---------------------------------------------------------------------------
// 7. Start
// ---------------------------------------------------------------------------

const server = serve(app, { port: 4001 });
console.log(`listening on http://localhost:${server.port}`);

// ---------------------------------------------------------------------------
// TYPE SAFETY PROOF — InferOutput / InferInput extract types from the client
// ---------------------------------------------------------------------------

import { mc, type InferOutput } from "../src";

const client = mc<typeof app>("http://localhost:4001");

// Hover over to see: InferOutput<typeof client["admin"]["stats"]["get"]>
// → { users: number; requests: number }

// @ts-expect-error — 'cache' was never derived
type _Proof1 = MaCtx["cache"];

// @ts-expect-error — 'nonexistent' does not exist on the stats output type
type _Proof2 = InferOutput<(typeof client)["admin"]["stats"]["get"]>["nonexistent"];
