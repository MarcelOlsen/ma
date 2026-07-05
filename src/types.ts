/**
 * The type layer. Everything generic lives here; the runtime files stay
 * close to plain JavaScript.
 *
 * The flow: route methods accumulate a RouteMap on the Ma type
 * ("GET /users/:id" → RouteDef), and Client<RouteMap> turns that map into
 * a typed path-proxy client. Schemas are Standard Schema (any vendor).
 */
import type { StandardSchemaV1 } from "@standard-schema/spec"

// --- shared utilities -------------------------------------------------------

export type MaybePromise<T> = T | Promise<T>

/** Per-request state accumulated via .derive() / .decorate(). */
export type ContextState = Record<string, unknown>

/**
 * Flat key merge — never intersections. Intersections nest one level per
 * .derive()/.guard() call, turn hovers into `A & B & C & ...` soup, and
 * TypeScript gives up on deep ones entirely. A flat mapped type stays flat
 * no matter how long the chain gets; later keys win on conflict.
 */
export type MergeCtx<A extends ContextState, B extends ContextState> = {
  [K in keyof A | keyof B]: K extends keyof B ? B[K] : K extends keyof A ? A[K] : never
}

// --- schema inference -------------------------------------------------------

/** What a caller provides to the schema (pre-transform). */
export type SchemaInput<S> = S extends StandardSchemaV1 ? StandardSchemaV1.InferInput<S> : never

/** What the schema validates to (post-transform). */
export type SchemaOutput<S> = S extends StandardSchemaV1 ? StandardSchemaV1.InferOutput<S> : never

/**
 * The options object accepted by route methods. Any Standard Schema library
 * works — zod, valibot, arktype, or a hand-rolled `~standard` object. Ma
 * only ever calls `schema["~standard"].validate()`.
 *
 * Validation runs params → query → body, first failure returns a structured
 * 400, and validated values replace the raw input (so coercions, defaults,
 * and transforms apply before the handler sees anything).
 */
export interface RouteSchemas {
  /** Validates/coerces path params. Raw values are strings; typing comes from the path literal even without this. */
  params?: StandardSchemaV1
  /** Validates/coerces the query. Raw values are strings; repeated keys collapse to the last value. */
  query?: StandardSchemaV1
  /** Validates the parsed body (JSON / form / multipart). c.body is unknown without this. */
  body?: StandardSchemaV1
  /** Pins the route's output type (wire format) and feeds OpenAPI. Not validated at runtime. */
  response?: StandardSchemaV1
  /** Error payload schema per status code. Enables c.error() and per-status client narrowing. */
  errors?: Record<number, StandardSchemaV1>
}

// --- paths ------------------------------------------------------------------

type ParamNames<TPath extends string> = TPath extends `${infer Head}/*`
  ? "*" | ParamNames<Head>
  : TPath extends `${string}:${infer Param}/${infer Rest}`
    ? Param | ParamNames<`/${Rest}`>
    : TPath extends `${string}:${infer Param}`
      ? Param
      : never

/** "/users/:id/posts/:postId" → { id: string; postId: string }; "/files/*" → { "*": string } */
export type ExtractParams<TPath extends string> = [ParamNames<TPath>] extends [never]
  ? Record<string, never>
  : { [K in ParamNames<TPath>]: string }

// --- route map --------------------------------------------------------------

/**
 * Type-level record of a single route. `body`/`query` hold the *client-side
 * input* types (`never` when the route declares no schema for them).
 */
export interface RouteDef {
  output: unknown
  body: unknown
  query: unknown
  errors: Record<number, unknown> | undefined
}

/** Map of "METHOD /path" → RouteDef. */
export type RouteMap = Record<string, RouteDef>

/** Flat merge of one new route into the map (no intersections). */
export type MergeRoute<TRoutes extends RouteMap, TKey extends string, TDef extends RouteDef> = {
  [K in keyof TRoutes | TKey]: K extends TKey ? TDef : K extends keyof TRoutes ? TRoutes[K] : never
}

type PrefixKey<TPrefix extends string, K> = K extends `${infer M} ${infer P}`
  ? `${M} ${TPrefix}${P}`
  : never

/** Merge a group's routes into the parent map with the prefix applied. */
export type MergeGroupRoutes<
  TRoutes extends RouteMap,
  TPrefix extends string,
  TGroup extends RouteMap,
> = {
  [K in keyof TRoutes | PrefixKey<TPrefix, keyof TGroup>]: K extends keyof TRoutes
    ? TRoutes[K]
    : K extends `${infer M} ${TPrefix}${infer P}`
      ? `${M} ${P}` extends keyof TGroup
        ? TGroup[`${M} ${P}`]
        : never
      : never
}

// --- response branding ------------------------------------------------------

declare const outputType: unique symbol
/**
 * A Response whose body type is known — produced by c.json() / c.text() /
 * c.html(). The phantom brand is how output inference survives handlers
 * that return Responses instead of plain values; a bare `new Response(...)`
 * has no brand, so its route types as `unknown` (Ma won't guess).
 */
export interface TypedResponse<T> extends Response {
  readonly [outputType]: T
}

declare const errorType: unique symbol
/**
 * A Response produced by c.error() — branded with its status and payload
 * type so it can be excluded from the route's success output automatically.
 */
export interface ErrorResponse<S extends number = number, T = unknown> extends Response {
  readonly [errorType]: { status: S; data: T }
}

/**
 * Success output type of a handler: TypedResponse brand → its T, c.error()
 * returns → dropped from the union, bare Response → unknown, anything else
 * → the value itself.
 */
export type ExtractOutput<H extends (...args: never[]) => unknown> = OutputOf<
  Awaited<ReturnType<H>>
>

type OutputOf<R> = R extends ErrorResponse
  ? never
  : R extends TypedResponse<infer T>
    ? T
    : R extends Response
      ? unknown
      : R

// --- client -----------------------------------------------------------------

export interface ClientOptions {
  headers?: Record<string, string>
}

/**
 * Honest response wrapper for routes without declared errors: `data` is
 * only the route's output type when the request actually succeeded — on
 * failure it is `unknown`, because Ma will not tell you a 500 body is a
 * User. Narrow on `ok`.
 */
export type ClientResponse<T> =
  | { ok: true; status: number; data: T; headers: Headers }
  | { ok: false; status: number; data: unknown; headers: Headers }

/**
 * Discriminated union for routes with declared errors — narrow by `ok`,
 * then by `status`, and `data` follows:
 *
 *     if (res.ok) res.data                  // success type
 *     else if (res.status === 404) res.data // the 404 schema's type
 *
 * The failure side is closed over the declared statuses: an undeclared
 * runtime status (say a 500 on a route that declares only 404) exists
 * outside this type. Deliberate — a catch-all arm would destroy narrowing
 * for the statuses you did declare.
 */
export type ClientResult<T, E extends Record<number, unknown>> =
  | { ok: true; status: number; data: T; headers: Headers }
  | {
      [K in keyof E & number]: { ok: false; status: K; data: E[K]; headers: Headers }
    }[keyof E & number]

/** ":id" path params of a path pattern as a union of names. */
type PathParams<TPath extends string> = TPath extends `${string}/:${infer P}/${infer Rest}`
  ? P | PathParams<`/${Rest}`>
  : TPath extends `${string}/:${infer P}`
    ? P
    : never

type MethodArgs<TDef extends RouteDef, TPath extends string> = ([PathParams<TPath>] extends [never]
  ? unknown
  : { [K in PathParams<TPath>]: string }) &
  ([TDef["query"]] extends [never] ? unknown : { query?: TDef["query"] }) &
  ([TDef["body"]] extends [never] ? unknown : { body: TDef["body"] }) & {
    headers?: Record<string, string>
  }

type MethodReturn<TDef extends RouteDef> =
  TDef["errors"] extends Record<number, unknown>
    ? ClientResult<TDef["output"], TDef["errors"]>
    : ClientResponse<TDef["output"]>

/** Args are optional only when the route has no path params and no body. */
type MethodCall<TDef extends RouteDef, TPath extends string> = [PathParams<TPath>] extends [never]
  ? [TDef["body"]] extends [never]
    ? (args?: MethodArgs<TDef, TPath>) => Promise<MethodReturn<TDef>>
    : (args: MethodArgs<TDef, TPath>) => Promise<MethodReturn<TDef>>
  : (args: MethodArgs<TDef, TPath>) => Promise<MethodReturn<TDef>>

/** HTTP methods that terminate at exactly TPath, keyed by lowercase name. */
type MethodsAt<TRoutes extends RouteMap, TPath extends string> = {
  [K in keyof TRoutes & string as K extends `${infer M} ${TPath}`
    ? Lowercase<M>
    : never]: MethodCall<TRoutes[K], TPath>
}

/** The path segment immediately following TPrefix, or never. */
type NextSegmentKey<
  TPath extends string,
  TPrefix extends string,
> = TPath extends `${TPrefix}/${infer Seg}/${string}`
  ? Seg extends ""
    ? never
    : Seg
  : TPath extends `${TPrefix}/${infer Seg}`
    ? Seg extends ""
      ? never
      : Seg
    : never

type AllNextKeys<TRoutes extends RouteMap, TPrefix extends string> = {
  [K in keyof TRoutes & string]: K extends `${string} ${infer P}`
    ? NextSegmentKey<P, TPrefix>
    : never
}[keyof TRoutes & string]

/** Recursion cap — prevents TS2589 on pathological route maps. */
type Depth = [never, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

type ClientTree<TRoutes extends RouteMap, TPrefix extends string = "", D extends number = 11> = [
  D,
] extends [never]
  ? unknown
  : MethodsAt<TRoutes, TPrefix extends "" ? "/" : TPrefix> & {
      [Seg in AllNextKeys<TRoutes, TPrefix>]: ClientTree<TRoutes, `${TPrefix}/${Seg}`, Depth[D]>
    }

/**
 * The typed RPC client shape, computed from a route map. Static segments
 * navigate by property access, params by bracket access, and HTTP methods
 * terminate the chain:
 *
 *     client.users[":id"].get({ id: "1" })
 *
 * You rarely name this type — mc() returns it — but it's exported for
 * building abstractions on top (e.g. passing a client into a service layer).
 */
export type Client<TRoutes extends RouteMap> = ClientTree<TRoutes>

// --- inference helpers ------------------------------------------------------

/**
 * Success body type of a client method:
 *
 *     type User = InferOutput<typeof client.users[":id"]["get"]>
 */
export type InferOutput<F extends (...args: never[]) => unknown> =
  Awaited<ReturnType<F>> extends infer R
    ? R extends { ok: true; data: infer T }
      ? T
      : never
    : never

/**
 * Declared-error union of a client method — the { ok: false; status; data }
 * members, one per declared status:
 *
 *     type Errs = InferErrors<typeof client.users[":id"]["get"]>
 */
export type InferErrors<F extends (...args: never[]) => unknown> = Extract<
  Awaited<ReturnType<F>>,
  { ok: false }
>

/**
 * Argument object type of a client method — path params, query, body,
 * headers, exactly as the call site takes them:
 *
 *     type CreateArgs = InferInput<typeof client.users.post>
 */
export type InferInput<F extends (...args: never[]) => unknown> = Parameters<F>[0]

/**
 * Context state accumulated on an app — everything c.get() can see after
 * the full decorate/derive/guard chain:
 *
 *     type Ctx = InferContext<typeof app>
 */
export type InferContext<T extends { _ctx: ContextState }> = T["_ctx"]
