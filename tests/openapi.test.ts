import { describe, expect, test } from "bun:test"
import { Type } from "@sinclair/typebox"
import { Ma } from "../src/core/app"

describe("openapi() spec generation", () => {
  test("basic structure with info", () => {
    const app = new Ma()
      .get("/health", (c) => c.json({ status: "ok" }))

    const spec = app.openapi({ title: "Test API", version: "1.0.0" })

    expect(spec.openapi).toBe("3.1.0")
    expect(spec.info).toEqual({ title: "Test API", version: "1.0.0" })
    expect(spec.paths).toBeDefined()
  })

  test("GET route with response schema", () => {
    const app = new Ma()
      .get("/users", {
        response: Type.Object({
          users: Type.Array(Type.Object({
            id: Type.Number(),
            name: Type.String(),
          })),
        }),
      }, (c) => ({ users: [] }))

    const spec = app.openapi({ title: "API", version: "1.0" })
    const paths = spec.paths as Record<string, Record<string, unknown>>

    expect(paths["/users"]).toBeDefined()
    const get = paths["/users"]["get"] as Record<string, unknown>
    expect(get).toBeDefined()

    const responses = get["responses"] as Record<string, unknown>
    const r200 = responses["200"] as Record<string, unknown>
    const content = r200["content"] as Record<string, Record<string, unknown>>
    const schema = content["application/json"]["schema"] as Record<string, unknown>
    expect(schema["type"]).toBe("object")
    expect(schema["properties"]).toBeDefined()
  })

  test("path params: :param → {param}", () => {
    const app = new Ma()
      .get("/users/:id", {
        params: Type.Object({ id: Type.String() }),
        response: Type.Object({ id: Type.String(), name: Type.String() }),
      }, (c) => ({ id: c.params.id, name: "Alice" }))

    const spec = app.openapi({ title: "API", version: "1.0" })
    const paths = spec.paths as Record<string, Record<string, unknown>>

    // Path converted from :id to {id}
    expect(paths["/users/{id}"]).toBeDefined()

    const get = paths["/users/{id}"]["get"] as Record<string, unknown>
    const params = get["parameters"] as Array<Record<string, unknown>>
    expect(params).toHaveLength(1)
    expect(params[0]["name"]).toBe("id")
    expect(params[0]["in"]).toBe("path")
    expect(params[0]["required"]).toBe(true)
  })

  test("query parameters", () => {
    const app = new Ma()
      .get("/search", {
        query: Type.Object({
          q: Type.String(),
          page: Type.Optional(Type.Number()),
        }),
      }, (c) => c.json({ results: [] }))

    const spec = app.openapi({ title: "API", version: "1.0" })
    const paths = spec.paths as Record<string, Record<string, unknown>>
    const get = paths["/search"]["get"] as Record<string, unknown>
    const params = get["parameters"] as Array<Record<string, unknown>>

    expect(params.length).toBeGreaterThanOrEqual(1)
    const qParam = params.find((p) => p["name"] === "q")
    expect(qParam).toBeDefined()
    expect(qParam!["in"]).toBe("query")
  })

  test("POST with request body", () => {
    const app = new Ma()
      .post("/users", {
        body: Type.Object({
          name: Type.String({ minLength: 1 }),
          email: Type.String(),
        }),
        response: Type.Object({ id: Type.Number() }),
      }, (c) => ({ id: 1 }))

    const spec = app.openapi({ title: "API", version: "1.0" })
    const paths = spec.paths as Record<string, Record<string, unknown>>
    const post = paths["/users"]["post"] as Record<string, unknown>

    const reqBody = post["requestBody"] as Record<string, unknown>
    expect(reqBody["required"]).toBe(true)
    const content = reqBody["content"] as Record<string, Record<string, unknown>>
    const schema = content["application/json"]["schema"] as Record<string, unknown>
    expect(schema["type"]).toBe("object")
    expect(schema["required"]).toContain("name")
    expect(schema["required"]).toContain("email")
  })

  test("typed errors become response entries", () => {
    const app = new Ma()
      .get("/users/:id", {
        params: Type.Object({ id: Type.String() }),
        response: Type.Object({ name: Type.String() }),
        errors: {
          404: Type.Object({ message: Type.String() }),
          403: Type.Object({ message: Type.String(), required: Type.String() }),
        },
      }, (c) => ({ name: "Alice" }))

    const spec = app.openapi({ title: "API", version: "1.0" })
    const paths = spec.paths as Record<string, Record<string, unknown>>
    const get = paths["/users/{id}"]["get"] as Record<string, unknown>
    const responses = get["responses"] as Record<string, unknown>

    // 200 from response schema
    expect(responses["200"]).toBeDefined()

    // 404 and 403 from errors
    expect(responses["404"]).toBeDefined()
    expect(responses["403"]).toBeDefined()

    const r404 = responses["404"] as Record<string, unknown>
    const content = (r404["content"] as Record<string, Record<string, unknown>>)["application/json"]
    const schema = content["schema"] as Record<string, unknown>
    expect(schema["type"]).toBe("object")
  })

  test("multiple methods on same path", () => {
    const app = new Ma()
      .get("/items", {
        response: Type.Array(Type.Object({ id: Type.Number() })),
      }, (c) => [])
      .post("/items", {
        body: Type.Object({ name: Type.String() }),
        response: Type.Object({ id: Type.Number() }),
      }, (c) => ({ id: 1 }))

    const spec = app.openapi({ title: "API", version: "1.0" })
    const paths = spec.paths as Record<string, Record<string, unknown>>

    expect(paths["/items"]["get"]).toBeDefined()
    expect(paths["/items"]["post"]).toBeDefined()
  })

  test("grouped routes include prefix", () => {
    const app = new Ma()
      .group("/api/v1", (g) => g
        .get("/users", (c) => c.json([]))
        .get("/posts", (c) => c.json([]))
      )

    const spec = app.openapi({ title: "API", version: "1.0" })
    const paths = spec.paths as Record<string, Record<string, unknown>>

    expect(paths["/api/v1/users"]).toBeDefined()
    expect(paths["/api/v1/posts"]).toBeDefined()
  })

  test("route without options produces minimal entry", () => {
    const app = new Ma()
      .get("/ping", (c) => c.json({ pong: true }))

    const spec = app.openapi({ title: "API", version: "1.0" })
    const paths = spec.paths as Record<string, Record<string, unknown>>
    const get = paths["/ping"]["get"] as Record<string, unknown>

    // Should still have a 200 response (no schema)
    const responses = get["responses"] as Record<string, unknown>
    expect(responses["200"]).toEqual({ description: "Successful response" })
  })

  test("spec is valid JSON (no symbols or functions)", () => {
    const app = new Ma()
      .get("/users/:id", {
        params: Type.Object({ id: Type.String() }),
        response: Type.Object({ id: Type.Number(), name: Type.String() }),
        errors: { 404: Type.Object({ message: Type.String() }) },
      }, (c) => ({ id: 1, name: "Alice" }))

    const spec = app.openapi({ title: "API", version: "1.0" })

    // Should serialize to JSON without errors (no symbols, functions, circular refs)
    const json = JSON.stringify(spec)
    expect(json).toBeDefined()
    const parsed = JSON.parse(json)
    expect(parsed.openapi).toBe("3.1.0")
  })
})
