import { describe, expect, test } from "bun:test"
import { Type } from "@sinclair/typebox"
import { Ma } from "../src/core/app"
import { HTTPException } from "../src/core/http-exception"

describe("HTTPException", () => {
  // ---------------------------------------------------------------------------
  // Construction
  // ---------------------------------------------------------------------------

  test("message defaults to HTTP status text", () => {
    expect(new HTTPException(404).message).toBe("Not Found")
    expect(new HTTPException(403).message).toBe("Forbidden")
    expect(new HTTPException(500).message).toBe("Internal Server Error")
    expect(new HTTPException(422).message).toBe("Unprocessable Entity")
  })

  test("accepts a custom message", () => {
    const err = new HTTPException(404, { message: "User not found" })
    expect(err.message).toBe("User not found")
    expect(err.status).toBe(404)
  })

  test("name is HTTPException", () => {
    expect(new HTTPException(400).name).toBe("HTTPException")
  })

  test("is an instance of Error", () => {
    expect(new HTTPException(400)).toBeInstanceOf(Error)
  })

  test("unknown status code falls back to HTTP {status}", () => {
    expect(new HTTPException(418).message).toBe("HTTP 418")
  })

  // ---------------------------------------------------------------------------
  // toResponse()
  // ---------------------------------------------------------------------------

  test("toResponse() returns plain text with correct status", async () => {
    const res = new HTTPException(403).toResponse()
    expect(res.status).toBe(403)
    expect(await res.text()).toBe("Forbidden")
  })

  test("toResponse() uses custom message when provided", async () => {
    const res = new HTTPException(401, { message: "Token expired" }).toResponse()
    expect(res.status).toBe(401)
    expect(await res.text()).toBe("Token expired")
  })

  test("toResponse() returns custom Response when provided", async () => {
    const custom = Response.json({ error: "custom" }, { status: 400 })
    const res = new HTTPException(400, { response: custom }).toResponse()
    expect(await res.json()).toEqual({ error: "custom" })
  })

  // ---------------------------------------------------------------------------
  // Integration with the lifecycle
  // ---------------------------------------------------------------------------

  test("thrown from handler — no onError hook — self-resolves", async () => {
    const app = new Ma()
      .get("/secret", () => { throw new HTTPException(403) })

    const res = await app.handle(new Request("http://localhost/secret"))
    expect(res.status).toBe(403)
    expect(await res.text()).toBe("Forbidden")
  })

  test("thrown with custom message resolves correctly", async () => {
    const app = new Ma()
      .get("/items/:id", () => { throw new HTTPException(404, { message: "Item not found" }) })

    const res = await app.handle(new Request("http://localhost/items/99"))
    expect(res.status).toBe(404)
    expect(await res.text()).toBe("Item not found")
  })

  test("thrown with custom Response resolves to that Response", async () => {
    const app = new Ma()
      .post("/auth", () => {
        throw new HTTPException(401, {
          response: Response.json({ error: "Unauthorized", reason: "no token" }, { status: 401 }),
        })
      })

    const res = await app.handle(new Request("http://localhost/auth", { method: "POST" }))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: "Unauthorized", reason: "no token" })
  })

  test("onError hook receives the HTTPException", async () => {
    let caught: unknown = null

    const app = new Ma()
      .onError((_c, err) => {
        caught = err
        return new Response("handled", { status: 200 })
      })
      .get("/boom", () => { throw new HTTPException(503) })

    await app.handle(new Request("http://localhost/boom"))
    expect(caught).toBeInstanceOf(HTTPException)
    expect((caught as HTTPException).status).toBe(503)
  })

  test("onError hook can pass-through HTTPException by re-throwing", async () => {
    const app = new Ma()
      .onError((_c, err) => {
        // Only handle non-HTTP errors; re-throw HTTPException for default handling
        if (err instanceof HTTPException) throw err
        return new Response("generic error", { status: 500 })
      })
      .get("/gone", () => { throw new HTTPException(410) })

    const res = await app.handle(new Request("http://localhost/gone"))
    // HTTPException self-resolved after the hook re-threw it
    expect(res.status).toBe(410)
    expect(await res.text()).toBe("Gone")
  })

  test("non-HTTP errors still produce 500 when no hook is registered", async () => {
    const app = new Ma()
      .get("/crash", () => { throw new Error("unexpected") })

    const res = await app.handle(new Request("http://localhost/crash"))
    expect(res.status).toBe(500)
  })

  // ---------------------------------------------------------------------------
  // Validation error format
  // ---------------------------------------------------------------------------

  test("invalid body returns structured JSON with source and issues", async () => {
    const app = new Ma()
      .post("/items", {
        body: Type.Object({ name: Type.String(), count: Type.Number() }),
      }, (c) => c.json({ ok: true }))

    const res = await app.handle(new Request("http://localhost/items", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: 123, count: "not-a-number" }),
    }))

    expect(res.status).toBe(400)
    const body = await res.json() as { error: string; source: string; issues: { path: string; message: string }[] }
    expect(body.error).toBe("Validation failed")
    expect(body.source).toBe("body")
    expect(Array.isArray(body.issues)).toBe(true)
    expect(body.issues.length).toBeGreaterThan(0)
    expect(body.issues[0]).toHaveProperty("path")
    expect(body.issues[0]).toHaveProperty("message")
  })

  test("invalid query returns structured JSON with source=query", async () => {
    const app = new Ma()
      .get("/search", {
        query: Type.Object({ page: Type.String(), limit: Type.String() }),
      }, (c) => c.json({ ok: true }))

    // Missing required "limit"
    const res = await app.handle(new Request("http://localhost/search?page=1"))
    expect(res.status).toBe(400)
    const body = await res.json() as { source: string }
    expect(body.source).toBe("query")
  })

  test("invalid params returns structured JSON with source=params", async () => {
    const app = new Ma()
      .get("/items/:id", {
        params: Type.Object({ id: Type.String({ minLength: 5 }) }),
      }, (c) => c.json({ ok: true }))

    const res = await app.handle(new Request("http://localhost/items/ab"))
    expect(res.status).toBe(400)
    const body = await res.json() as { source: string }
    expect(body.source).toBe("params")
  })
})
