/**
 * OpenAPI 3.1 from the same schemas that validate requests and type the client.
 *
 *   bun run examples/openapi.ts
 *   curl localhost:3000/openapi.json
 */
import { Ma } from "@ma/core"
import { z } from "zod"

const app = new Ma()
  .get(
    "/users/:id",
    {
      params: z.object({ id: z.string() }),
      response: z.object({ id: z.string(), name: z.string() }),
      errors: { 404: z.object({ message: z.string() }) },
    },
    (c) => ({ id: c.params.id, name: "Alice" }),
  )
  .post(
    "/users",
    {
      body: z.object({ name: z.string().min(1), email: z.email() }),
      response: z.object({ id: z.string() }),
    },
    () => ({ id: "3" }),
  )

const spec = app.openapi({
  title: "Users API",
  version: "1.0.0",
  description: "Generated from the route schemas — zod converts natively via Standard JSON Schema.",
})

app.get("/openapi.json", () => spec)

console.log(JSON.stringify(spec, null, 2))
const server = Bun.serve({ port: 3000, fetch: app.fetch })
console.log(`spec served at ${server.url}openapi.json`)
