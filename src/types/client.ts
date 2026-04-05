import type { RouteMap, RouteDefinition } from "./route"
import type { TSchema, Static } from "@sinclair/typebox"

// ---------------------------------------------------------------------------
// Depth limiter — prevents TypeScript infinite recursion on recursive types
// ---------------------------------------------------------------------------

type Depth = [never, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

// ---------------------------------------------------------------------------
// Response wrapper
// ---------------------------------------------------------------------------

export interface ClientResponse<T> {
  data: T
  json(): Promise<T>
  text(): Promise<string>
  ok: boolean
  status: number
  headers: Headers
}

/**
 * Discriminated union result for routes that declare typed errors.
 *
 *   if (res.ok) res.data              // TSuccess
 *   else if (res.status === 404) res.data  // TErrors[404]
 */
export type ClientResult<TSuccess, TErrors extends Record<number, unknown>> =
  | { ok: true;  data: TSuccess; status: number; headers: Headers }
  | { [K in keyof TErrors & number]: { ok: false; data: TErrors[K]; status: K; headers: Headers } }[keyof TErrors & number]

// ---------------------------------------------------------------------------
// Path analysis helpers
// ---------------------------------------------------------------------------

/**
 * The next path segment key immediately after TPrefix.
 *
 *   NextSegmentKey<"/users/:id/posts", "/users"> → ":id"
 *   NextSegmentKey<"/users",           "">       → "users"
 */
type NextSegmentKey<TPath extends string, TPrefix extends string> =
  TPath extends `${TPrefix}/${infer Seg}/${string}` ? Seg :
  TPath extends `${TPrefix}/${infer Seg}` ? Seg :
  never

/**
 * Union of all unique next segment keys across every route, for a given prefix.
 */
type AllNextKeys<TRoutes extends RouteMap, TPrefix extends string> = {
  [K in keyof TRoutes & string]: K extends `${string} ${infer P}` ? NextSegmentKey<P, TPrefix> : never
}[keyof TRoutes & string]

/**
 * Extract all param names from a path string.
 *
 *   PathParams<"/users/:id/posts/:postId"> → "id" | "postId"
 */
type PathParams<TPath extends string> =
  TPath extends `${string}/:${infer Param}/${infer Rest}`
    ? Param | PathParams<`/${Rest}`>
    : TPath extends `${string}/:${infer Param}`
      ? Param
      : never

// ---------------------------------------------------------------------------
// Method call type
// ---------------------------------------------------------------------------

/**
 * The argument object for a method call.
 *
 * - Path params are flat at the top level: { id: string }
 * - query is optional (always omittable in HTTP)
 * - body is required when defined
 */
type MethodArgs<TDef extends RouteDefinition, TPath extends string> =
  (PathParams<TPath> extends never ? {} : { [K in PathParams<TPath>]: string }) &
  (NonNullable<TDef["input"]>["query"] extends TSchema ? { query?: Static<NonNullable<TDef["input"]>["query"]> } : {}) &
  (NonNullable<TDef["input"]>["body"] extends TSchema ? { body: Static<NonNullable<TDef["input"]>["body"]> } : {}) &
  { headers?: Record<string, string> }

/** Routes with declared errors return ClientResult (discriminated union); others return ClientResponse. */
type MethodReturn<TDef extends RouteDefinition> =
  TDef["errors"] extends Record<number, unknown>
    ? ClientResult<TDef["output"], TDef["errors"]>
    : ClientResponse<TDef["output"]>

/**
 * A typed HTTP method function.
 * Args are optional when no params and no required body.
 */
type MethodCall<TDef extends RouteDefinition, TPath extends string> =
  [PathParams<TPath>] extends [never]
    ? NonNullable<TDef["input"]>["body"] extends TSchema
      ? (args: MethodArgs<TDef, TPath>) => Promise<MethodReturn<TDef>>
      : (args?: MethodArgs<TDef, TPath>) => Promise<MethodReturn<TDef>>
    : (args: MethodArgs<TDef, TPath>) => Promise<MethodReturn<TDef>>

/**
 * HTTP methods available at an exact path, keyed by lowercase method name.
 *
 *   MethodsAt<Routes, "/users"> → { get: ..., post: ... }
 */
type MethodsAt<TRoutes extends RouteMap, TPath extends string> = {
  [K in keyof TRoutes & string as K extends `${infer M} ${TPath}` ? Lowercase<M> : never]:
    MethodCall<TRoutes[K & string], TPath>
}

// ---------------------------------------------------------------------------
// Recursive client tree
// ---------------------------------------------------------------------------

/**
 * A tree of path segments where:
 * - Static segments are navigated by property access:  client.users
 * - Param segments use bracket notation:               client.users[":id"]
 * - HTTP methods terminate the chain:                  client.users[":id"].get({ id: "1" })
 *
 * Recursion is capped by the Depth tuple to prevent TS2589.
 */
type ClientTree<TRoutes extends RouteMap, TPrefix extends string = "", D extends number = 10> =
  [D] extends [never] ? never :
  MethodsAt<TRoutes, TPrefix> &
  { [Seg in AllNextKeys<TRoutes, TPrefix>]: ClientTree<TRoutes, `${TPrefix}/${Seg}`, Depth[D]> }

// ---------------------------------------------------------------------------
// Public exports
// ---------------------------------------------------------------------------

export type Client<TRoutes extends RouteMap> = ClientTree<TRoutes>

/** Options for the mc() client constructor. */
export interface ClientOptions {
  headers?: Record<string, string>
}

/**
 * Infer the JSON response body type from a client method.
 *
 *   type User = InferOutput<typeof client.users[":id"]["get"]>
 *   //   ^-- { id: number; name: string; email: string }
 */
export type InferOutput<THandler extends (...args: never[]) => unknown> =
  Awaited<ReturnType<THandler>> extends ClientResponse<infer T> ? T :
  Awaited<ReturnType<THandler>> extends { ok: true; data: infer T } ? T :
  never

/**
 * Infer the declared error types from a client method as a discriminated union.
 *
 *   type Err = InferErrors<typeof client.users[":id"]["get"]>
 *   //   ^-- { ok: false; status: 404; data: { message: string } }
 *   //      | { ok: false; status: 403; data: { message: string; required: string } }
 */
export type InferErrors<THandler extends (...args: never[]) => unknown> =
  Awaited<ReturnType<THandler>> extends ClientResult<infer _T, infer _E>
    ? Extract<Awaited<ReturnType<THandler>>, { ok: false }>
    : never

/**
 * Infer the request arguments type from a client method.
 *
 *   type Args = InferInput<typeof client.users["post"]>
 *   //   ^-- { body: { name: string; email: string } }
 */
export type InferInput<THandler extends (...args: never[]) => unknown> =
  Parameters<THandler>[0]
