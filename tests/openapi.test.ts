import { describe, expect, test } from "bun:test"
import { z } from "zod"
import { Ma } from "../src/index"
import { standard } from "./assert"

describe("openapi", () => {
  const app = new Ma()
    .get(
      "/users/:id",
      {
        params: z.object({ id: z.string() }),
        query: z.object({ expand: z.string().optional() }),
        response: z.object({ id: z.string(), name: z.string() }),
        errors: { 404: z.object({ message: z.string() }) },
      },
      (c) => ({ id: c.params.id, name: "A" }),
    )
    .post("/users", { body: z.object({ name: z.string() }) }, (c) => c.body)
    .get("/plain", () => "no schemas at all")

  const spec = app.openapi({ title: "Test API", version: "1.0.0" }) as {
    openapi: string
    paths: Record<string, Record<string, Record<string, unknown>>>
  }

  test("emits 3.1 with {param} path syntax", () => {
    expect(spec.openapi).toBe("3.1.0")
    expect(Object.keys(spec.paths).toSorted()).toEqual(["/plain", "/users", "/users/{id}"])
  })

  test("zod schemas convert via native Standard JSON Schema", () => {
    const op = spec.paths["/users/{id}"]?.["get"] as {
      parameters: { name: string; in: string; required: boolean; schema: unknown }[]
      responses: Record<string, { content?: Record<string, { schema: unknown }> }>
    }
    expect(op.parameters).toEqual([
      { name: "id", in: "path", required: true, schema: { type: "string" } },
      { name: "expand", in: "query", required: false, schema: { type: "string" } },
    ])
    expect(op.responses["200"]?.content?.["application/json"]?.schema).toEqual({
      type: "object",
      properties: { id: { type: "string" }, name: { type: "string" } },
      required: ["id", "name"],
      additionalProperties: false,
    })
    expect(op.responses["404"]).toBeDefined()
  })

  test("request bodies use the schema input side", () => {
    const op = spec.paths["/users"]?.["post"] as {
      requestBody: { content: Record<string, { schema: { required: string[] } }> }
    }
    expect(op.requestBody.content["application/json"]?.schema.required).toEqual(["name"])
  })

  test("schema-less routes still appear", () => {
    expect(spec.paths["/plain"]?.["get"]).toEqual({
      responses: { "200": { description: "Successful response" } },
    })
  })

  test("the whole spec is JSON-serializable with no vendor keys", () => {
    const text = JSON.stringify(spec)
    expect(text).not.toContain("~standard")
    expect(text).not.toContain("$schema")
  })

  test("plain JSON Schema objects pass through structurally", () => {
    const jsonSchema = Object.assign(
      { type: "object", properties: { n: { type: "number" } }, required: ["n"] },
      standard<{ n: number }>((v) => ({ value: v as { n: number } })),
    )
    const app2 = new Ma().post("/n", { body: jsonSchema }, (c) => c.body)
    const spec2 = app2.openapi({ title: "T", version: "1" }) as {
      paths: Record<
        string,
        { post: { requestBody: { content: Record<string, { schema: unknown }> } } }
      >
    }
    expect(spec2.paths["/n"]?.post.requestBody.content["application/json"]?.schema).toEqual({
      type: "object",
      properties: { n: { type: "number" } },
      required: ["n"],
    })
  })

  test("unconvertible schemas throw a clear error unless convert is passed", () => {
    const opaque = standard<string>((v) => ({ value: String(v) }))
    const app3 = new Ma().post("/s", { body: opaque }, (c) => c.body)
    expect(() => app3.openapi({ title: "T", version: "1" })).toThrow(/hand-rolled.*convert/s)
    const spec3 = app3.openapi(
      { title: "T", version: "1" },
      { convert: () => ({ type: "string" }) },
    ) as { paths: Record<string, { post: { requestBody: unknown } }> }
    expect(spec3.paths["/s"]?.post.requestBody).toEqual({
      required: true,
      content: { "application/json": { schema: { type: "string" } } },
    })
  })
})
