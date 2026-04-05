import { describe, expect, test } from "bun:test"
import { Type } from "@sinclair/typebox"
import { Ma } from "../src/core/app"
import { HTTPException } from "../src/core/http-exception"
import { mc } from "../src/client/index"

function startServer(app: Ma) {
  return Bun.serve({ port: 0, fetch: (req) => app.handle(req) })
}

// App shared across multiple tests
const app = new Ma()
  .get("/users/:id", {
    params: Type.Object({ id: Type.String() }),
    response: Type.Object({ id: Type.Number(), name: Type.String() }),
    errors: {
      404: Type.Object({ message: Type.String() }),
      403: Type.Object({ message: Type.String(), required: Type.String() }),
    },
  }, (c) => {
    if (c.params.id === "forbidden") throw new HTTPException(403, { json: { message: "Forbidden", required: "admin" } })
    if (c.params.id === "missing") throw new HTTPException(404, { json: { message: "Not found" } })
    return c.json({ id: Number(c.params.id), name: "Alice" })
  })
  .post("/items", {
    body: Type.Object({ name: Type.String() }),
    response: Type.Object({ id: Type.Number() }),
    errors: {
      422: Type.Object({ field: Type.String(), issue: Type.String() }),
    },
  }, (c) => {
    if (c.body.name === "bad") throw new HTTPException(422, { json: { field: "name", issue: "invalid" } })
    return c.json({ id: 1 })
  })

describe("typed errors — runtime behavior", () => {
  // -------------------------------------------------------------------------
  // Success paths
  // -------------------------------------------------------------------------

  test("successful response has ok: true and typed data", async () => {
    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    const res = await client.users[":id"].get({ id: "1" })
    expect(res.ok).toBe(true)
    expect(res.status).toBe(200)
    if (res.ok) {
      expect(res.data).toEqual({ id: 1, name: "Alice" })
    }

    server.stop()
  })

  // -------------------------------------------------------------------------
  // Error paths
  // -------------------------------------------------------------------------

  test("404 error: ok is false, status is 404, data is typed error payload", async () => {
    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    const res = await client.users[":id"].get({ id: "missing" })
    expect(res.ok).toBe(false)
    expect(res.status).toBe(404)
    if (!res.ok && res.status === 404) {
      expect(res.data).toEqual({ message: "Not found" })
    }

    server.stop()
  })

  test("403 error: ok is false, status is 403, data is typed error payload", async () => {
    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    const res = await client.users[":id"].get({ id: "forbidden" })
    expect(res.ok).toBe(false)
    expect(res.status).toBe(403)
    if (!res.ok && res.status === 403) {
      expect(res.data).toEqual({ message: "Forbidden", required: "admin" })
    }

    server.stop()
  })

  test("422 error on POST route", async () => {
    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    const res = await client.items.post({ body: { name: "bad" } })
    expect(res.ok).toBe(false)
    expect(res.status).toBe(422)
    if (!res.ok && res.status === 422) {
      expect(res.data).toEqual({ field: "name", issue: "invalid" })
    }

    server.stop()
  })

  // -------------------------------------------------------------------------
  // Route without errors — returns ClientResponse (no discriminated union)
  // -------------------------------------------------------------------------

  test("route without errors: ok and data are accessible directly", async () => {
    const plainApp = new Ma()
      .get("/hello", (c) => c.json({ greeting: "hi" }))

    const server = startServer(plainApp)
    const client = mc<typeof plainApp>(`http://localhost:${server.port}`)

    const res = await client.hello.get()
    expect(res.ok).toBe(true)
    expect(res.data).toEqual({ greeting: "hi" })

    server.stop()
  })

  // -------------------------------------------------------------------------
  // HTTPException without json option — not a typed error
  // -------------------------------------------------------------------------

  test("HTTPException with no json still produces error response", async () => {
    const textApp = new Ma()
      .get("/fail", () => { throw new HTTPException(500) })

    const server = startServer(textApp)
    const client = mc<typeof textApp>(`http://localhost:${server.port}`)

    const res = await client.fail.get()
    expect(res.ok).toBe(false)
    expect(res.status).toBe(500)

    server.stop()
  })

  // -------------------------------------------------------------------------
  // Error payload is accessible via data field
  // -------------------------------------------------------------------------

  test("error data is accessible via .data without calling .json()", async () => {
    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    const res = await client.users[":id"].get({ id: "missing" })
    // data is pre-parsed — no async needed
    expect(res.data).toEqual({ message: "Not found" })

    server.stop()
  })
})
