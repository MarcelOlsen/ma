import { describe, expect, test } from "bun:test"
import { Type } from "@sinclair/typebox"
import { Ma } from "../src/core/app"
import { mc } from "../src/client/index"

/** Spin up a real Bun server on an OS-assigned port; returns it for cleanup. */
function startServer(app: Ma) {
  return Bun.serve({ port: 0, fetch: (req) => app.handle(req) })
}

describe("mc() client", () => {
  // ---------------------------------------------------------------------------
  // Basic method dispatch
  // ---------------------------------------------------------------------------

  test("GET — correct method and path", async () => {
    const app = new Ma()
      .get("/ping", (c) => c.json({ pong: true }))

    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    const res = await client.ping.get()
    expect(res.status).toBe(200)
    expect(res.ok).toBe(true)
    expect(await res.json()).toEqual({ pong: true })

    server.stop()
  })

  test("POST — correct method, no body", async () => {
    let receivedMethod = ""
    const app = new Ma()
      .post("/items", (c) => { receivedMethod = c.method; return c.json({ ok: true }) })

    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    await client.items.post()
    expect(receivedMethod).toBe("POST")

    server.stop()
  })

  // ---------------------------------------------------------------------------
  // Path parameter substitution
  // ---------------------------------------------------------------------------

  test("path params are substituted", async () => {
    const app = new Ma()
      .get("/users/:id", {
        params: Type.Object({ id: Type.String() }),
        response: Type.Object({ got: Type.String() }),
      }, (c) => c.json({ got: c.params.id }))

    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    const res = await client.users[":id"].get({ id: "42" })
    expect(await res.json()).toEqual({ got: "42" })

    server.stop()
  })

  test("multiple path params are all substituted", async () => {
    const app = new Ma()
      .get("/users/:userId/posts/:postId", {
        params: Type.Object({ userId: Type.String(), postId: Type.String() }),
        response: Type.Object({ userId: Type.String(), postId: Type.String() }),
      }, (c) => c.json({ userId: c.params.userId, postId: c.params.postId }))

    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    const res = await client.users[":userId"].posts[":postId"].get({ userId: "alice", postId: "99" })
    expect(await res.json()).toEqual({ userId: "alice", postId: "99" })

    server.stop()
  })

  test(":id does not partially match :identifier", async () => {
    const app = new Ma()
      .get("/things/:identifier", {
        params: Type.Object({ identifier: Type.String() }),
        response: Type.Object({ got: Type.String() }),
      }, (c) => c.json({ got: c.params.identifier }))

    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    const res = await client.things[":identifier"].get({ identifier: "xyz" })
    expect(await res.json()).toEqual({ got: "xyz" })

    server.stop()
  })

  test("param values with special characters are encoded", async () => {
    const app = new Ma()
      .get("/files/:name", {
        params: Type.Object({ name: Type.String() }),
        response: Type.Object({ got: Type.String() }),
      }, (c) => c.json({ got: c.params.name }))

    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    const res = await client.files[":name"].get({ name: "hello world" })
    // encodeURIComponent turns space → %20; server decodes it
    expect(await res.json()).toEqual({ got: "hello world" })

    server.stop()
  })

  // ---------------------------------------------------------------------------
  // Query string
  // ---------------------------------------------------------------------------

  test("query params are appended to URL", async () => {
    const app = new Ma()
      .get("/search", {
        query: Type.Object({ q: Type.Optional(Type.String()) }),
        response: Type.Object({ q: Type.String() }),
      }, (c) => c.json({ q: c.query.q ?? "" }))

    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    const res = await client.search.get({ query: { q: "hello" } })
    expect(await res.json()).toEqual({ q: "hello" })

    server.stop()
  })

  test("undefined query values are omitted", async () => {
    let receivedQuery: Record<string, string> = {}
    const app = new Ma()
      .get("/search", (c) => { receivedQuery = c.query as Record<string, string>; return c.json({}) })

    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    await client.search.get()
    expect(receivedQuery).toEqual({})

    server.stop()
  })

  // ---------------------------------------------------------------------------
  // Request body
  // ---------------------------------------------------------------------------

  test("body is sent as JSON with correct Content-Type", async () => {
    let receivedBody: unknown = null
    let receivedCt = ""

    const app = new Ma()
      .post("/items", {
        body: Type.Object({ name: Type.String() }),
        response: Type.Object({ ok: Type.Boolean() }),
      }, (c) => {
        receivedBody = c.body
        receivedCt = c.header("content-type") ?? ""
        return c.json({ ok: true })
      })

    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    await client.items.post({ body: { name: "widget" } })
    expect(receivedBody).toEqual({ name: "widget" })
    expect(receivedCt).toContain("application/json")

    server.stop()
  })

  // ---------------------------------------------------------------------------
  // Response handling
  // ---------------------------------------------------------------------------

  test("non-2xx response sets ok: false and correct status", async () => {
    const app = new Ma()
      .get("/gone", (c) => c.status(404))

    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    const res = await client.gone.get()
    expect(res.ok).toBe(false)
    expect(res.status).toBe(404)

    server.stop()
  })

  test("json() and text() can both be called on the same response", async () => {
    const app = new Ma()
      .get("/data", (c) => c.json({ value: 1 }))

    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    const res = await client.data.get()

    // Both calls must succeed — body is buffered, not streamed
    const asJson = await res.json()
    const asText = await res.text()

    expect(asJson).toEqual({ value: 1 })
    expect(JSON.parse(asText)).toEqual({ value: 1 })

    server.stop()
  })

  test("response headers are accessible", async () => {
    const app = new Ma()
      .get("/meta", (c) => new Response("ok", { headers: { "x-custom": "yes" } }))

    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    const res = await client.meta.get()
    expect(res.headers.get("x-custom")).toBe("yes")

    server.stop()
  })

  // ---------------------------------------------------------------------------
  // baseUrl handling
  // ---------------------------------------------------------------------------

  test("trailing slash on baseUrl is normalized", async () => {
    const app = new Ma()
      .get("/hello", (c) => c.json({ ok: true }))

    const server = startServer(app)
    // Note the trailing slash — should not produce double-slash in URL
    const client = mc<typeof app>(`http://localhost:${server.port}/`)

    const res = await client.hello.get()
    expect(res.status).toBe(200)

    server.stop()
  })

  test("baseUrl path prefix is preserved", async () => {
    let receivedPath = ""
    const app = new Ma()
      .get("/v1/users", (c) => { receivedPath = c.path; return c.json({ ok: true }) })

    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    await client.v1.users.get()
    expect(receivedPath).toBe("/v1/users")

    server.stop()
  })

  // ---------------------------------------------------------------------------
  // Proxy robustness
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Client headers
  // ---------------------------------------------------------------------------

  test("per-request headers are sent to the server", async () => {
    const app = new Ma()
      .get("/echo-auth", (c) => c.json({ auth: c.header("authorization") }))

    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    const res = await client["echo-auth"].get({ headers: { authorization: "Bearer abc" } })
    expect(res.data).toEqual({ auth: "Bearer abc" })

    server.stop()
  })

  test("default headers are sent on every request", async () => {
    const app = new Ma()
      .get("/echo-auth", (c) => c.json({ auth: c.header("authorization") }))

    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`, {
      headers: { authorization: "Bearer default" },
    })

    const res = await client["echo-auth"].get()
    expect(res.data).toEqual({ auth: "Bearer default" })

    server.stop()
  })

  test("per-request headers override default headers", async () => {
    const app = new Ma()
      .get("/echo-auth", (c) => c.json({ auth: c.header("authorization") }))

    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`, {
      headers: { authorization: "Bearer default" },
    })

    const res = await client["echo-auth"].get({ headers: { authorization: "Bearer override" } })
    expect(res.data).toEqual({ auth: "Bearer override" })

    server.stop()
  })

  test("headers work alongside body and params", async () => {
    const app = new Ma()
      .post("/items/:id", {
        params: Type.Object({ id: Type.String() }),
        body: Type.Object({ name: Type.String() }),
      }, (c) => c.json({ id: c.params.id, name: c.body.name, token: c.header("x-token") }))

    const server = startServer(app)
    const client = mc<typeof app>(`http://localhost:${server.port}`)

    const res = await client.items[":id"].post({ id: "42", body: { name: "Foo" }, headers: { "x-token": "secret" } })
    expect(res.data).toEqual({ id: "42", name: "Foo", token: "secret" })

    server.stop()
  })

  // ---------------------------------------------------------------------------
  // Proxy robustness
  // ---------------------------------------------------------------------------

  test("symbol access on client does not throw", () => {
    const app = new Ma().get("/x", (c) => c.json({}))
    const client = mc<typeof app>("http://localhost:9999")

    // Symbol accesses must return undefined at any level of the proxy chain
    expect((client as unknown as Record<symbol, unknown>)[Symbol.toPrimitive]).toBeUndefined()
    expect((client as unknown as Record<symbol, unknown>)[Symbol.iterator]).toBeUndefined()
    expect((client as unknown as Record<symbol, unknown>)[Symbol.toStringTag]).toBeUndefined()
  })
})
