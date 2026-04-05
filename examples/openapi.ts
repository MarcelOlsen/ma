/**
 * Example — OpenAPI spec generation.
 *
 * Demonstrates:
 *   - app.openapi() generates an OpenAPI 3.1 spec from route schemas
 *   - Path params, query params, request body, response, and errors all mapped
 *   - Serve the spec as a JSON endpoint
 *   - TypeBox schemas are the single source of truth for both types AND docs
 *
 * Run: bun run examples/openapi.ts
 */

import { Ma, HTTPException, mc } from "../src"
import { serve } from "../src/adapters/bun"
import { Type } from "@sinclair/typebox"

// ---------------------------------------------------------------------------
// 1. App with typed routes
// ---------------------------------------------------------------------------

const app = new Ma()
  .get("/users", {
    query: Type.Object({
      page: Type.Optional(Type.Number({ description: "Page number" })),
      limit: Type.Optional(Type.Number({ description: "Items per page" })),
    }),
    response: Type.Array(Type.Object({
      id: Type.Number(),
      name: Type.String(),
      email: Type.String(),
    })),
  }, (c) => [
    { id: 1, name: "Alice", email: "alice@example.com" },
  ])

  .get("/users/:id", {
    params: Type.Object({ id: Type.String() }),
    response: Type.Object({
      id: Type.Number(),
      name: Type.String(),
      email: Type.String(),
    }),
    errors: {
      404: Type.Object({ message: Type.String() }),
    },
  }, (c) => {
    if (c.params.id === "999") throw new HTTPException(404, { json: { message: "Not found" } })
    return { id: Number(c.params.id), name: "Alice", email: "alice@example.com" }
  })

  .post("/users", {
    body: Type.Object({
      name: Type.String({ minLength: 1, description: "User's full name" }),
      email: Type.String({ description: "Email address" }),
    }),
    response: Type.Object({ id: Type.Number(), name: Type.String(), email: Type.String() }),
    errors: {
      409: Type.Object({ message: Type.String(), existing: Type.Number() }),
    },
  }, (c) => ({ id: 1, name: c.body.name, email: c.body.email }))

  .delete("/users/:id", {
    params: Type.Object({ id: Type.String() }),
    errors: {
      404: Type.Object({ message: Type.String() }),
    },
  }, (c) => {
    return c.json({ deleted: true })
  })

// ---------------------------------------------------------------------------
// 2. Generate and serve the spec
// ---------------------------------------------------------------------------

const spec = app.openapi({
  title: "Users API",
  version: "1.0.0",
  description: "A typed REST API with auto-generated OpenAPI docs",
})

// Pretty-print the spec
console.log(JSON.stringify(spec, null, 2))

// You could also serve it as an endpoint:
// app.get("/openapi.json", () => new Response(JSON.stringify(spec), {
//   headers: { "content-type": "application/json" },
// }))
