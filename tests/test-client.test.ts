import { describe, expect, test } from "bun:test"
import { Type } from "@sinclair/typebox"
import { Ma } from "../src/core/app"
import { HTTPException } from "../src/core/http-exception"
import { mc } from "../src/client/index"

describe("mc() test client — no server needed", () => {
  test("basic GET returns typed data", async () => {
    const app = new Ma()
      .get("/hello", (c) => c.json({ greeting: "hi" }))

    const client = mc(app)

    const res = await client.hello.get()
    expect(res.ok).toBe(true)
    expect(res.data).toEqual({ greeting: "hi" })
  })

  test("POST with body", async () => {
    const app = new Ma()
      .post("/items", {
        body: Type.Object({ name: Type.String() }),
        response: Type.Object({ id: Type.Number(), name: Type.String() }),
      }, (c) => ({ id: 1, name: c.body.name }))

    const client = mc(app)

    const res = await client.items.post({ body: { name: "Widget" } })
    expect(res.ok).toBe(true)
    expect(res.data).toEqual({ id: 1, name: "Widget" })
  })

  test("path params work", async () => {
    const app = new Ma()
      .get("/users/:id", {
        params: Type.Object({ id: Type.String() }),
      }, (c) => c.json({ id: c.params.id }))

    const client = mc(app)

    const res = await client.users[":id"].get({ id: "42" })
    expect(res.data).toEqual({ id: "42" })
  })

  test("query params work", async () => {
    const app = new Ma()
      .get("/search", {
        query: Type.Object({ q: Type.String() }),
      }, (c) => c.json({ query: c.query.q }))

    const client = mc(app)

    const res = await client.search.get({ query: { q: "typescript" } })
    expect(res.data).toEqual({ query: "typescript" })
  })

  test("headers are passed through", async () => {
    const app = new Ma()
      .get("/auth", (c) => {
        const token = c.header("authorization")
        if (!token) throw new HTTPException(401)
        return c.json({ token })
      })

    const client = mc(app, { headers: { authorization: "Bearer test" } })

    const res = await client.auth.get()
    expect(res.ok).toBe(true)
    expect(res.data).toEqual({ token: "Bearer test" })
  })

  test("per-request headers override defaults", async () => {
    const app = new Ma()
      .get("/echo", (c) => c.json({ auth: c.header("authorization") }))

    const client = mc(app, { headers: { authorization: "default" } })

    const res = await client.echo.get({ headers: { authorization: "override" } })
    expect(res.data).toEqual({ auth: "override" })
  })

  test("error responses have correct status", async () => {
    const app = new Ma()
      .get("/fail", () => { throw new HTTPException(403) })

    const client = mc(app)

    const res = await client.fail.get()
    expect(res.ok).toBe(false)
    expect(res.status).toBe(403)
  })

  test("typed errors work with discriminated union", async () => {
    const app = new Ma()
      .get("/users/:id", {
        params: Type.Object({ id: Type.String() }),
        response: Type.Object({ name: Type.String() }),
        errors: {
          404: Type.Object({ message: Type.String() }),
        },
      }, (c) => {
        if (c.params.id === "missing") throw new HTTPException(404, { json: { message: "Not found" } })
        return { name: "Alice" }
      })

    const client = mc(app)

    const ok = await client.users[":id"].get({ id: "1" })
    expect(ok.ok).toBe(true)

    const fail = await client.users[":id"].get({ id: "missing" })
    expect(fail.ok).toBe(false)
    expect(fail.status).toBe(404)
    if (!fail.ok && fail.status === 404) {
      expect(fail.data).toEqual({ message: "Not found" })
    }
  })

  test("derives and decorations work", async () => {
    const app = new Ma()
      .decorate("version", "1.0")
      .derive(() => ({ ts: Date.now() }))
      .get("/info", (c) => c.json({ version: c.get("version"), hasTs: typeof c.get("ts") === "number" }))

    const client = mc(app)

    const res = await client.info.get()
    expect(res.data).toEqual({ version: "1.0", hasTs: true })
  })

  test("no type annotation needed — types inferred from app", async () => {
    const app = new Ma()
      .get("/ping", (c) => c.json({ pong: true }))

    // No <typeof app> needed!
    const client = mc(app)

    const res = await client.ping.get()
    expect(res.data).toEqual({ pong: true })
  })
})
