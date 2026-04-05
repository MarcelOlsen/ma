import type { TSchema } from "@sinclair/typebox"
import type { Static } from "@sinclair/typebox"
import type { ExtractOutput } from "./response"
import type { InputSchema } from "./schema"

/**
 * A single route's type information.
 */
export interface RouteDefinition {
  output: unknown
  errors?: Record<number, unknown> | undefined
  input?: InputSchema
}

/**
 * Map of "METHOD /path" → RouteDefinition.
 */
export type RouteMap = Record<string, RouteDefinition>

/**
 * Flat merge of a new route into the route map.
 * Never uses intersection — always produces a mapped type.
 */
/** Route definition entry — omits `errors` when none are declared (required by exactOptionalPropertyTypes). */
type RouteDefEntry<TOutput, TInput extends InputSchema, TErrors extends Record<number, unknown> | undefined> =
  [TErrors] extends [undefined]
    ? { output: TOutput; input: TInput }
    : { output: TOutput; errors: TErrors; input: TInput }

export type MergeRoute<
  TRoutes extends RouteMap,
  TKey extends string,
  TOutput,
  TInput extends InputSchema = {},
  TErrors extends Record<number, unknown> | undefined = undefined,
> = {
  [K in keyof TRoutes | TKey]: K extends TKey
    ? RouteDefEntry<TOutput, TInput, TErrors>
    : K extends keyof TRoutes
      ? TRoutes[K]
      : never
}

/**
 * Extract path parameters from a path pattern.
 * "/users/:id/posts/:postId" → { id: string; postId: string }
 */
export type ExtractParams<T extends string> =
  T extends `${string}:${infer Param}/${infer Rest}`
    ? { [K in Param | keyof ExtractParams<Rest>]: string }
    : T extends `${string}:${infer Param}`
      ? { [K in Param]: string }
      : Record<string, never>

/**
 * Build the route key from method + path.
 * e.g. "GET", "/users/:id" → "GET /users/:id"
 */
export type RouteKey<
  TMethod extends string,
  TPath extends string,
> = `${Uppercase<TMethod>} ${TPath}`

/**
 * Prefix all route keys in a RouteMap with TPrefix.
 * e.g. PrefixRoutes<"/api", { "GET /users": ... }> → { "GET /api/users": ... }
 *
 * The `extends RouteDefinition ? ... : never` ensures TypeScript can prove
 * the value type satisfies RouteDefinition when used as a RouteMap.
 */
export type PrefixRoutes<TPrefix extends string, TRoutes extends RouteMap> = {
  [K in keyof TRoutes as K extends `${infer Method} ${infer Path}`
    ? `${Method} ${TPrefix}${Path}`
    : never]: TRoutes[K] extends RouteDefinition ? TRoutes[K] : never
}

/**
 * Merge a group's prefixed routes into the parent route map (flat, no intersections).
 *
 * The value branch reverse-strips the prefix (`"GET /api/users"` → `"GET /users"`) so
 * TypeScript can look up `TGroupRoutes["GET /users"]` directly and prove the value
 * satisfies `RouteDefinition` without going through a remapped index.
 */
export type MergeGroupRoutes<
  TRoutes extends RouteMap,
  TPrefix extends string,
  TGroupRoutes extends RouteMap,
> = {
  [K in
    | keyof TRoutes
    | (keyof TGroupRoutes extends `${infer M} ${infer P}` ? `${M} ${TPrefix}${P}` : never)]: K extends keyof TRoutes
    ? TRoutes[K]
    : K extends `${infer M} ${TPrefix}${infer P}`
      ? `${M} ${P}` extends keyof TGroupRoutes
        ? TGroupRoutes[`${M} ${P}`]
        : never
      : never
}

/**
 * Resolve the output type for a route:
 * - If a response schema is provided, use Static<TResponseSchema>
 * - Otherwise, fall back to ExtractOutput<H> from the handler
 */
export type ResolveOutput<
  H extends (...args: never[]) => unknown,
  TResponseSchema,
> = TResponseSchema extends TSchema ? Static<TResponseSchema> : ExtractOutput<H>
