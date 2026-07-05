import type { StandardJSONSchemaV1, StandardSchemaV1 } from "@standard-schema/spec"
import type { RouteSchemas } from "./types"

export interface OpenApiInfo {
  title: string
  version: string
  description?: string
}

export interface OpenApiOptions {
  /** Fallback converter for schemas whose vendor implements neither Standard JSON Schema nor plain JSON Schema shapes. */
  convert?: (schema: StandardSchemaV1) => Record<string, unknown>
}

export interface RouteRegistration {
  method: string
  path: string
  schemas: RouteSchemas | null
}

type Json = Record<string, unknown>

const TARGET = { target: "draft-2020-12" } as const

/**
 * Convert a Standard Schema to JSON Schema. Resolution order:
 * user converter → Standard JSON Schema (`~standard.jsonSchema`, e.g. zod 4) →
 * the schema object itself when it is structurally JSON Schema.
 */
function toJsonSchema(
  schema: StandardSchemaV1,
  side: "input" | "output",
  convert?: OpenApiOptions["convert"],
): Json {
  if (convert) return clean(convert(schema))
  const std = schema["~standard"] as Partial<StandardJSONSchemaV1.Props>
  if (std.jsonSchema) {
    return clean(side === "input" ? std.jsonSchema.input(TARGET) : std.jsonSchema.output(TARGET))
  }
  if (looksLikeJsonSchema(schema)) {
    return clean(JSON.parse(JSON.stringify(schema)) as Json)
  }
  throw new Error(
    `Cannot convert a "${schema["~standard"].vendor}" schema to JSON Schema. ` +
      `Pass a converter: app.openapi(info, { convert })`,
  )
}

const JSON_SCHEMA_KEYS = [
  "type",
  "properties",
  "items",
  "anyOf",
  "oneOf",
  "allOf",
  "enum",
  "const",
  "$ref",
]

function looksLikeJsonSchema(schema: object): boolean {
  return JSON_SCHEMA_KEYS.some((key) => key in schema)
}

/** Drop noise that has no place inside an OpenAPI operation. */
function clean(schema: Json): Json {
  const { $schema: _, "~standard": __, ...rest } = schema
  return rest
}

export function buildOpenApi(
  routes: RouteRegistration[],
  info: OpenApiInfo,
  options: OpenApiOptions = {},
): Json {
  const paths: Record<string, Json> = {}

  for (const { method, path, schemas } of routes) {
    const oaPath = path.replace(/:(\w+)/g, "{$1}")
    const operation: Json = {}
    const parameters: Json[] = []

    if (schemas?.params) {
      parameters.push(...toParameters(schemas.params, "path", options.convert))
    }
    if (schemas?.query) {
      parameters.push(...toParameters(schemas.query, "query", options.convert))
    }
    if (parameters.length > 0) operation["parameters"] = parameters

    if (schemas?.body) {
      operation["requestBody"] = {
        required: true,
        content: {
          "application/json": { schema: toJsonSchema(schemas.body, "input", options.convert) },
        },
      }
    }

    const responses: Json = {
      "200": schemas?.response
        ? {
            description: "Successful response",
            content: {
              "application/json": {
                schema: toJsonSchema(schemas.response, "output", options.convert),
              },
            },
          }
        : { description: "Successful response" },
    }
    for (const [status, schema] of Object.entries(schemas?.errors ?? {})) {
      responses[status] = {
        description: `Error ${status}`,
        content: {
          "application/json": { schema: toJsonSchema(schema, "output", options.convert) },
        },
      }
    }
    operation["responses"] = responses

    const existing = paths[oaPath]
    if (existing) existing[method.toLowerCase()] = operation
    else paths[oaPath] = { [method.toLowerCase()]: operation }
  }

  return { openapi: "3.1.0", info, paths }
}

/** Explode an object schema into OpenAPI path/query parameter entries. */
function toParameters(
  schema: StandardSchemaV1,
  location: "path" | "query",
  convert?: OpenApiOptions["convert"],
): Json[] {
  const json = toJsonSchema(schema, "input", convert)
  const properties = (json["properties"] ?? {}) as Record<string, Json>
  const required = (json["required"] ?? []) as string[]
  return Object.entries(properties).map(([name, propSchema]) => ({
    name,
    in: location,
    required: location === "path" || required.includes(name),
    schema: propSchema,
  }))
}
