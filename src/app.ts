import type { StandardSchemaV1 } from "@standard-schema/spec"
import { Context } from "./context"
import { HttpError } from "./error"
import { buildOpenApi, type OpenApiInfo, type OpenApiOptions } from "./openapi"
import { Router } from "./router"
import type {
  ContextState,
  ErrorResponse,
  ExtractOutput,
  ExtractParams,
  MaybePromise,
  MergeCtx,
  MergeGroupRoutes,
  MergeRoute,
  RouteMap,
  RouteSchemas,
  SchemaInput,
  SchemaOutput,
  TypedResponse,
} from "./types"

const METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"] as const

// --- route method typing ----------------------------------------------------

/** Error map (status → payload type) resolved from a route's `errors` schemas. */
type CtxErrors<S extends RouteSchemas> =
  S["errors"] extends Record<number, StandardSchemaV1>
    ? { [K in keyof S["errors"] & number]: SchemaOutput<S["errors"][K]> }
    : Record<never, never>

/** The context a handler sees, resolved from path pattern + schemas. */
type CtxOf<TCtx extends ContextState, TPath extends string, S extends RouteSchemas> = Context<
  TCtx,
  S["params"] extends StandardSchemaV1 ? SchemaOutput<S["params"]> : ExtractParams<TPath>,
  S["query"] extends StandardSchemaV1 ? SchemaOutput<S["query"]> : Record<string, string>,
  S["body"] extends StandardSchemaV1 ? SchemaOutput<S["body"]> : unknown,
  CtxErrors<S>
>

/**
 * When a response schema is given it pins what the handler may return:
 * the wire type itself, a c.json() of it, or a typed error. Response
 * schemas document and pin — they do not transform or validate at runtime.
 */
type HandlerResult<S extends RouteSchemas> = S["response"] extends StandardSchemaV1
  ? MaybePromise<
      | SchemaOutput<S["response"]>
      | TypedResponse<SchemaOutput<S["response"]>>
      | ErrorResponse<number, unknown>
    >
  : unknown

/** RouteDef recorded in the route map for a schema route. */
type DefOf<S extends RouteSchemas, H extends (...args: never[]) => unknown> = {
  output: S["response"] extends StandardSchemaV1 ? SchemaOutput<S["response"]> : ExtractOutput<H>
  body: S["body"] extends StandardSchemaV1 ? SchemaInput<S["body"]> : never
  query: S["query"] extends StandardSchemaV1 ? SchemaInput<S["query"]> : never
  errors: S["errors"] extends Record<number, StandardSchemaV1> ? CtxErrors<S> : undefined
}

/**
 * One route-registering method (get/post/…). Two call shapes:
 *
 *     .get("/users/:id", (c) => ...)           // output inferred from the return
 *     .get("/users/:id", { params, query, body, response, errors }, (c) => ...)
 *
 * Each call returns Ma with the new route merged into TRoutes — the chain
 * accumulates the whole API surface in `typeof app`.
 */
export type RouteMethod<M extends string, TCtx extends ContextState, TRoutes extends RouteMap> = {
  <
    TPath extends string,
    H extends (
      c: Context<TCtx, ExtractParams<TPath>, Record<string, string>, unknown, Record<never, never>>,
    ) => unknown,
  >(
    path: TPath,
    handler: H,
  ): Ma<
    TCtx,
    MergeRoute<
      TRoutes,
      `${M} ${TPath}`,
      { output: ExtractOutput<H>; body: never; query: never; errors: undefined }
    >
  >
  <
    TPath extends string,
    S extends RouteSchemas,
    H extends (c: CtxOf<TCtx, TPath, S>) => HandlerResult<S>,
  >(
    path: TPath,
    schemas: S,
    handler: H,
  ): Ma<TCtx, MergeRoute<TRoutes, `${M} ${TPath}`, DefOf<S, H>>>
}

// --- runtime ----------------------------------------------------------------

type ErasedHandler = (c: Context) => unknown
type Hook = (c: Context) => unknown

interface RouteStore {
  handler: ErasedHandler
  schemas: RouteSchemas | null
  guards: Hook[]
  derives: Hook[]
}

interface Registration {
  method: string
  path: string
  schemas: RouteSchemas | null
  store: RouteStore
}

function toResponse(value: unknown): Response {
  if (value instanceof Response) return value
  if (value === null || value === undefined) return new Response(null, { status: 204 })
  if (typeof value === "string") {
    return new Response(value, { headers: { "content-type": "text/plain; charset=utf-8" } })
  }
  return Response.json(value)
}

function validationError(
  source: "params" | "query" | "body",
  issues: readonly StandardSchemaV1.Issue[],
): Response {
  return Response.json(
    {
      error: "Validation failed",
      source,
      issues: issues.map((issue) => ({ path: issuePath(issue), message: issue.message })),
    },
    { status: 400 },
  )
}

function issuePath(issue: StandardSchemaV1.Issue): string {
  if (!issue.path || issue.path.length === 0) return ""
  const keys = issue.path.map((seg) =>
    typeof seg === "object" && seg !== null && "key" in seg ? String(seg.key) : String(seg),
  )
  return `/${keys.join("/")}`
}

async function applyDerives(ctx: Context, derives: Hook[]): Promise<void> {
  for (const derive of derives) {
    const derived = await derive(ctx)
    if (derived !== null && typeof derived === "object") {
      for (const [key, value] of Object.entries(derived)) ctx.set(key, value)
    }
  }
}

// --- Ma ---------------------------------------------------------------------

/**
 * The app. A chainable builder whose type accumulates every route, derive,
 * decoration, and guard — `typeof app` carries the entire API surface, which
 * is what the mc() client and InferContext read.
 *
 * At runtime it is one mutable object; the accumulation is purely
 * type-level via the _ctx/_routes phantoms. Serve it anywhere that speaks
 * Request/Response:
 *
 *     Bun.serve({ port: 3000, fetch: app.fetch })
 *     Deno.serve(app.fetch)
 */
export class Ma<
  TCtx extends ContextState = Record<never, never>,
  TRoutes extends RouteMap = Record<never, never>,
> {
  /** Phantom — context state type, for InferContext. */
  declare readonly _ctx: TCtx
  /** Phantom — route map type, for the RPC client. */
  declare readonly _routes: TRoutes

  declare readonly get: RouteMethod<"GET", TCtx, TRoutes>
  declare readonly post: RouteMethod<"POST", TCtx, TRoutes>
  declare readonly put: RouteMethod<"PUT", TCtx, TRoutes>
  declare readonly delete: RouteMethod<"DELETE", TCtx, TRoutes>
  declare readonly patch: RouteMethod<"PATCH", TCtx, TRoutes>
  declare readonly head: RouteMethod<"HEAD", TCtx, TRoutes>
  declare readonly options: RouteMethod<"OPTIONS", TCtx, TRoutes>

  /**
   * Web-standard fetch handler, pre-bound so it can be passed around freely:
   * Bun.serve({ fetch: app.fetch }), Deno.serve(app.fetch), or call it
   * directly with a Request in tests.
   */
  readonly fetch = (req: Request): Promise<Response> => this.handle(req)

  #router = new Router<RouteStore>()
  #registrations: Registration[] = []
  #derives: Hook[] = []
  #guards: Hook[] = []
  #state: Record<string, unknown> = {}
  #onRequest: Hook[] = []
  #onError: ((c: Context, error: unknown) => unknown)[] = []
  #onResponse: ((c: Context, res: Response) => unknown)[] = []
  #notFound: ErasedHandler | null = null

  constructor() {
    const self = this as unknown as Record<string, unknown>
    for (const method of METHODS) {
      self[method.toLowerCase()] = (path: string, a: unknown, b?: unknown) =>
        this.#add(method, path, a, b)
    }
  }

  #add(method: string, path: string, a: unknown, b?: unknown): this {
    const schemas = typeof a === "function" ? null : (a as RouteSchemas)
    const handler = (typeof a === "function" ? a : b) as ErasedHandler
    const store: RouteStore = {
      handler,
      schemas,
      guards: [...this.#guards],
      derives: [...this.#derives],
    }
    this.#router.add(method, path, store)
    this.#registrations.push({ method, path, schemas, store })
    return this
  }

  /**
   * Run a function on every request and merge its result into the context,
   * fully typed. The mechanism for per-request state: auth, loaded
   * resources, request IDs.
   *
   * Derives run in registration order, each seeing the state of the previous
   * ones, and — like guards — apply to routes registered after them. May be
   * async; throwing (e.g. HttpError) routes to onError like any handler error.
   */
  derive<TNew extends ContextState>(
    fn: (c: Context<TCtx>) => MaybePromise<TNew>,
  ): Ma<MergeCtx<TCtx, TNew>, TRoutes> {
    this.#derives.push(fn as Hook)
    return this as unknown as Ma<MergeCtx<TCtx, TNew>, TRoutes>
  }

  /**
   * Set a static value once, at startup — zero per-request cost. For
   * singletons: a database handle, config, a version string. The reference
   * is shared across requests; per-request state belongs in .derive().
   */
  decorate<K extends string, V>(key: K, value: V): Ma<MergeCtx<TCtx, { [P in K]: V }>, TRoutes> {
    this.#state[key] = value
    return this as unknown as Ma<MergeCtx<TCtx, { [P in K]: V }>, TRoutes>
  }

  /**
   * Run a check on every request AND narrow the context type for routes
   * registered after this point. TNarrow is your claim about what the check
   * establishes; the function is the proof — keep them in sync, the same way
   * a user-defined type guard's `is` clause is trusted.
   *
   *     .derive((c) => ({ user: getUser(c) }))       // user: User | null
   *     .guard<{ user: User }>((c) => {
   *       if (!c.get("user")) throw new HttpError(401)
   *     })
   *     .get("/me", (c) => c.get("user").name)       // User — no cast
   *
   * Short-circuit by throwing or returning a Response; void means "pass".
   * Without a type argument, it's purely a runtime check.
   */
  guard<TNarrow extends ContextState = Record<never, never>>(
    fn: (c: Context<TCtx>) => MaybePromise<void | Response>,
  ): Ma<MergeCtx<TCtx, TNarrow>, TRoutes> {
    this.#guards.push(fn as Hook)
    return this as unknown as Ma<MergeCtx<TCtx, TNarrow>, TRoutes>
  }

  /**
   * Apply a plugin: any function from app to app — no plugin API, just
   * function application. Whatever it adds (derives, guards, routes,
   * decorations) carries through in the returned type. Position matters
   * exactly like .derive()/.guard(): a plugin's guards protect only routes
   * registered after .use().
   */
  use<TNewCtx extends ContextState, TNewRoutes extends RouteMap>(
    plugin: (app: Ma<TCtx, TRoutes>) => Ma<TNewCtx, TNewRoutes>,
  ): Ma<TNewCtx, TNewRoutes> {
    return plugin(this)
  }

  /**
   * Register routes under a path prefix. Nests; inherits the guards and
   * derives active at the call site; guards/derives added inside the
   * callback stay scoped to the group. Route types merge back into the
   * parent, so the client sees full prefixed paths.
   */
  group<TPrefix extends string, TGroupRoutes extends RouteMap>(
    prefix: TPrefix,
    fn: (app: Ma<TCtx, Record<never, never>>) => Ma<TCtx, TGroupRoutes>,
  ): Ma<TCtx, MergeGroupRoutes<TRoutes, TPrefix, TGroupRoutes>> {
    const sub = new Ma()
    sub.#guards = [...this.#guards]
    sub.#derives = [...this.#derives]
    fn(sub as unknown as Ma<TCtx, Record<never, never>>)
    for (const reg of sub.#registrations) {
      const path = prefix + reg.path
      this.#router.add(reg.method, path, reg.store)
      this.#registrations.push({ ...reg, path })
    }
    return this as unknown as Ma<TCtx, MergeGroupRoutes<TRoutes, TPrefix, TGroupRoutes>>
  }

  /**
   * Runs before every matched route's handler (after validation and
   * derives), in registration order. Return a Response to short-circuit —
   * rate limiting, maintenance mode. Void means "continue".
   */
  onRequest(fn: (c: Context<TCtx>) => MaybePromise<void | Response>): this {
    this.#onRequest.push(fn as Hook)
    return this
  }

  /**
   * Handles anything thrown by derives, guards, or handlers. Hooks run in
   * registration order; the first to return a Response takes over. If none
   * does: an HttpError becomes its own response, anything else a plain 500.
   * The thrown error is never serialized into the response by default —
   * leaking details is an opt-in you write here.
   */
  onError(fn: (c: Context<TCtx>, error: unknown) => MaybePromise<void | Response>): this {
    this.#onError.push(fn as (c: Context, error: unknown) => unknown)
    return this
  }

  /**
   * Observes every response after it is decided — logging, metrics. Cannot
   * replace the response, on purpose; that pattern produces
   * action-at-a-distance bugs.
   */
  onResponse(fn: (c: Context<TCtx>, res: Response) => MaybePromise<void>): this {
    this.#onResponse.push(fn as (c: Context, res: Response) => unknown)
    return this
  }

  /**
   * Handler for unmatched requests. Runs with a real context (decorations
   * and derives applied, params/query empty); the return value goes through
   * normal response coercion.
   */
  notFound(fn: (c: Context<TCtx>) => unknown): this {
    this.#notFound = fn as ErasedHandler
    return this
  }

  /**
   * OpenAPI 3.1 document generated from the route schemas — the same
   * schemas that validate requests and type the client, so the spec cannot
   * drift from the code. Conversion order per schema: options.convert →
   * Standard JSON Schema (~standard.jsonSchema, zod 4+) → structural
   * pass-through for schemas that already are JSON Schema. Throws with the
   * vendor name when a schema can't be converted.
   */
  openapi(info: OpenApiInfo, options?: OpenApiOptions): Record<string, unknown> {
    return buildOpenApi(this.#registrations, info, options)
  }

  /**
   * Handle one Request — the whole framework at runtime. The order:
   * match → parse (params/query/body) → validate (params, query, body;
   * first failure 400s) → context + derives → onRequest → guards → handler
   * → response coercion → queued cookies → onResponse.
   */
  async handle(req: Request): Promise<Response> {
    const url = new URL(req.url)
    const match = this.#router.find(req.method, url.pathname)
    if (!match) return this.#handleNotFound(req, url)
    const { store } = match

    const params: Record<string, string> = {}
    for (const [key, raw] of Object.entries(match.params)) {
      try {
        params[key] = decodeURIComponent(raw)
      } catch {
        params[key] = raw
      }
    }

    const query: Record<string, string> = {}
    url.searchParams.forEach((value, key) => {
      query[key] = value
    })

    let body: unknown = null
    if (req.method !== "GET" && req.method !== "HEAD") {
      const contentType = req.headers.get("content-type") ?? ""
      if (contentType.includes("application/json")) {
        try {
          body = await req.json()
        } catch {
          return Response.json({ error: "Malformed JSON" }, { status: 400 })
        }
      } else if (
        contentType.includes("application/x-www-form-urlencoded") ||
        contentType.includes("multipart/form-data")
      ) {
        body = formToObject(await req.formData())
      }
    }

    const inputs: { params: unknown; query: unknown; body: unknown } = { params, query, body }
    const schemas = store.schemas
    for (const source of ["params", "query", "body"] as const) {
      const schema = schemas?.[source]
      if (!schema) continue
      const result = await schema["~standard"].validate(inputs[source])
      if (result.issues) return validationError(source, result.issues)
      inputs[source] = result.value
    }

    const ctx = new Context({ req, url, ...inputs, state: { ...this.#state } })

    let res: Response
    try {
      await applyDerives(ctx, store.derives)
      res = (await this.#shortCircuit(ctx, store)) ?? toResponse(await store.handler(ctx))
    } catch (error) {
      res = await this.#resolveError(ctx, error)
    }

    for (const [name, value] of ctx.outHeaders) res.headers.append(name, value)
    for (const hook of this.#onResponse) await hook(ctx, res)
    return res
  }

  async #shortCircuit(ctx: Context, store: RouteStore): Promise<Response | null> {
    for (const hook of this.#onRequest) {
      const result = await hook(ctx)
      if (result instanceof Response) return result
    }
    for (const guard of store.guards) {
      const result = await guard(ctx)
      if (result instanceof Response) return result
    }
    return null
  }

  async #resolveError(ctx: Context, error: unknown): Promise<Response> {
    for (const hook of this.#onError) {
      const result = await hook(ctx, error)
      if (result instanceof Response) return result
    }
    if (error instanceof HttpError) return error.toResponse()
    return new Response("Internal Server Error", { status: 500 })
  }

  async #handleNotFound(req: Request, url: URL): Promise<Response> {
    if (!this.#notFound) return new Response("Not Found", { status: 404 })
    const ctx = new Context({
      req,
      url,
      params: {},
      query: {},
      body: null,
      state: { ...this.#state },
    })
    try {
      await applyDerives(ctx, this.#derives)
      return toResponse(await this.#notFound(ctx))
    } catch (error) {
      return this.#resolveError(ctx, error)
    }
  }
}

function formToObject(form: FormData): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  form.forEach((value, key) => {
    const existing = out[key]
    if (existing === undefined) out[key] = value
    else if (Array.isArray(existing)) existing.push(value)
    else out[key] = [existing, value]
  })
  return out
}
