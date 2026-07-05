/**
 * CRUD basics: routing, validation, derived context.
 *
 *   bun run examples/basic.ts
 *   curl localhost:3000/users
 *   curl localhost:3000/users/1
 *   curl -X POST localhost:3000/users -H 'content-type: application/json' -d '{"name":"Carol"}'
 */
import { Ma } from "@ma/core"
import { z } from "zod"

const users = new Map([
  ["1", { id: "1", name: "Alice" }],
  ["2", { id: "2", name: "Bob" }],
])

const app = new Ma()
  .derive((c) => ({ requestId: c.header("x-request-id") ?? crypto.randomUUID() }))
  .get("/users", (c) => {
    console.log(`[${c.get("requestId")}] listing users`)
    return [...users.values()]
  })
  .get("/users/:id", (c) => users.get(c.params.id) ?? c.redirect("/users"))
  .post("/users", { body: z.object({ name: z.string().min(1) }) }, (c) => {
    const id = String(users.size + 1)
    const user = { id, name: c.body.name }
    users.set(id, user)
    return c.json(user, { status: 201 })
  })
  .delete("/users/:id", (c) => {
    users.delete(c.params.id)
    return null // → 204
  })

const server = Bun.serve({ port: 3000, fetch: app.fetch })
console.log(`listening on ${server.url}`)
