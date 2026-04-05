/**
 * Ma — glue layer connecting router, lifecycle, and context.
 *
 * Generics live on the public API surface only. All internal runtime
 * code operates on concrete types via the private _add / handle methods.
 */

import { Router as RadixRouter } from "./router"
import type { Method, RouteMatch } from "./router"
import { Context } from "./context"
import { execute, createHookSet, mergeHooks } from "./lifecycle"
import type {
  HookSet,
  GuardHook,
  ParseHook,
  TransformHook,
  AfterHandleHook,
  ErrorHook,
  ResponseHook,
} from "./lifecycle"
import { TypeCompiler } from "@sinclair/typebox/compiler"
import type { TSchema, TObject, Static } from "@sinclair/typebox"
import type { TypeCheck, ValueErrorIterator } from "@sinclair/typebox/compiler"
import type { ContextState, MergeCtx, ResolvedResponse } from "../types/context"
import type { RouteMap, MergeRoute, RouteKey, ResolveOutput, MergeGroupRoutes } from "../types/route"
import type { ExtractOutput } from "../types/response"
import type { InputSchema } from "../types/schema"
import { serializeCookie } from "./cookies"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function validationError(source: "params" | "body" | "query", errors: ValueErrorIterator): Response {
  const issues = Array.from(errors).map((e) => ({ path: e.path, message: e.message }))
  return Response.json({ error: "Validation failed", source, issues }, { status: 400 })
}

/**
 * Coerce any handler return value into a Response.
 *
 *   Response / TypedResponse  → pass through
 *   null / undefined          → 204 No Content
 *   string                    → text/plain
 *   number                    → status-only response (e.g. return 404)
 *   Uint8Array / ArrayBuffer  → application/octet-stream
 *   everything else           → application/json (JSON.stringify)
 */
function toResponse(value: unknown): Response {
  if (value instanceof Response) return value
  if (value === null || value === undefined) return new Response(null, { status: 204 })
  if (typeof value === "string") {
    return new Response(value, { headers: { "content-type": "text/plain; charset=utf-8" } })
  }
  if (typeof value === "number") return new Response(null, { status: value })
  if (value instanceof ArrayBuffer) {
    return new Response(value, { headers: { "content-type": "application/octet-stream" } })
  }
  if (value instanceof Uint8Array) {
    return new Response(value.buffer as ArrayBuffer, { headers: { "content-type": "application/octet-stream" } })
  }
  return new Response(JSON.stringify(value), {
    headers: { "content-type": "application/json; charset=utf-8" },
  })
}

// ---------------------------------------------------------------------------
// Error resolution
// ---------------------------------------------------------------------------

/** Map each declared error schema to its static type. Undefined when no errors declared. */
type ResolveErrors<TInput extends InputSchema> =
  TInput["errors"] extends { [status: number]: TSchema }
    ? { [K in keyof TInput["errors"] & number]: Static<TInput["errors"][K]> }
    : undefined

// ---------------------------------------------------------------------------
// WebSocket types
// ---------------------------------------------------------------------------

/**
 * Untyped WebSocket socket — send accepts raw data.
 */
export interface WsSocket {
  send(data: string | ArrayBuffer | Uint8Array): void
  close(code?: number, reason?: string): void
  readonly readyState: number
}

/**
 * Typed WebSocket socket — send accepts a specific type.
 * When a `send` schema is declared, TSend is Static<TSchema>.
 * The framework auto-stringifies objects via JSON.stringify.
 */
export interface TypedWsSocket<TSend> {
  send(data: TSend): void
  close(code?: number, reason?: string): void
  readonly readyState: number
}

/** @internal — compiled WS route stored in the WS router. */
export interface WsRouteConfig {
  receiveValidator: TypeCheck<TSchema> | null
  typedSend: boolean
  open: ((ws: WsSocket, ctx: Context) => void | Promise<void>) | undefined
  message: ((ws: WsSocket, data: unknown, ctx: Context) => void | Promise<void>) | undefined
  close: ((ws: WsSocket, code: number, reason: string, ctx: Context) => void | Promise<void>) | undefined
}

// ---------------------------------------------------------------------------
// Internal types
// ---------------------------------------------------------------------------

interface CompiledRoute {
  handler: (c: Context) => Response | Promise<Response>
  params: TypeCheck<TSchema> | null
  body: TypeCheck<TSchema> | null
  query: TypeCheck<TSchema> | null
  hooks: Partial<HookSet>
}

interface RouteRegistration {
  method: Method
  path: string
  compiled: CompiledRoute
  options: InputSchema | null
}

// ---------------------------------------------------------------------------
// OpenAPI helpers
// ---------------------------------------------------------------------------

/** Strip TypeBox-internal symbol keys and metadata to produce clean JSON Schema. */
function stripTypebox(schema: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(schema)) {
    // Skip TypeBox internals
    if (key === "static" || key === "$static" || key.startsWith("[")) continue
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      result[key] = stripTypebox(value as Record<string, unknown>)
    } else if (Array.isArray(value)) {
      result[key] = value.map((item) =>
        item !== null && typeof item === "object" && !Array.isArray(item)
          ? stripTypebox(item as Record<string, unknown>)
          : item,
      )
    } else {
      result[key] = value
    }
  }
  return result
}

// ---------------------------------------------------------------------------
// Ma
// ---------------------------------------------------------------------------

class Ma<TCtx extends ContextState = {}, TRoutes extends RouteMap = {}> {
  /** Phantom type — exposes context shape for InferContext<typeof app>. */
  readonly _ctx!: TCtx
  /** Phantom type — exposes route map for the RPC client. */
  readonly _routes!: TRoutes

  private _router = new RadixRouter()
  private _wsRouter = new RadixRouter()
  private _hooks: HookSet = createHookSet()
  private _guards: GuardHook[] = []
  private _derives: Array<(c: Context) => unknown> = []
  private _decorations: Record<string, unknown> = {}
  private _registrations: RouteRegistration[] = []
  private _notFound: ((c: Context) => Response | Promise<Response>) | null = null

  // -------------------------------------------------------------------------
  // Route registration (private, untyped runtime)
  // -------------------------------------------------------------------------

  private _add(method: Method, path: string, a: unknown, b?: unknown): this {
    let options: InputSchema | null = null
    let handler: (c: Context) => Response | Promise<Response>

    if (typeof a === "function") {
      handler = a as (c: Context) => Response | Promise<Response>
    } else {
      options = a as InputSchema
      handler = b as (c: Context) => Response | Promise<Response>
    }

    // Snapshot current guards into per-route onBeforeHandle hooks.
    // This ensures guards only apply to routes registered after the guard.
    const guardSnapshot = this._guards.length > 0 ? [...this._guards] : []
    const routeHooks: Partial<HookSet> = { ...(options?.hooks ?? {}) }
    if (guardSnapshot.length > 0) {
      routeHooks.onBeforeHandle = [
        ...guardSnapshot,
        ...(options?.hooks?.onBeforeHandle ?? []),
      ]
    }

    const compiled: CompiledRoute = {
      // Wrap so plain return values are coerced to Response automatically.
      handler: async (c) => toResponse(await handler(c)),
      params: options?.params ? TypeCompiler.Compile(options.params) : null,
      body: options?.body ? TypeCompiler.Compile(options.body) : null,
      query: options?.query ? TypeCompiler.Compile(options.query) : null,
      hooks: routeHooks,
    }

    this._registrations.push({ method, path, compiled, options })
    this._router.add(method, path, compiled)
    return this
  }

  // -------------------------------------------------------------------------
  // HTTP methods — two overloads each:
  //   1. (path, handler)          — output inferred from handler
  //   2. (path, options, handler) — output from response schema
  // -------------------------------------------------------------------------

  get<TPath extends string, H extends (c: Context<TCtx>) => unknown>(path: TPath, handler: H): Ma<TCtx, MergeRoute<TRoutes, RouteKey<"GET", TPath>, ExtractOutput<H>>>
  get<TPath extends string, TInput extends InputSchema, H extends (c: Context<TCtx, TInput, ResolvedResponse<TInput>>) => unknown>(path: TPath, options: TInput, handler: H): Ma<TCtx, MergeRoute<TRoutes, RouteKey<"GET", TPath>, ResolveOutput<H, TInput["response"]>, TInput, ResolveErrors<TInput>>>
  get(p: string, a: unknown, b?: unknown): unknown { return this._add("GET", p, a, b) }

  post<TPath extends string, H extends (c: Context<TCtx>) => unknown>(path: TPath, handler: H): Ma<TCtx, MergeRoute<TRoutes, RouteKey<"POST", TPath>, ExtractOutput<H>>>
  post<TPath extends string, TInput extends InputSchema, H extends (c: Context<TCtx, TInput, ResolvedResponse<TInput>>) => unknown>(path: TPath, options: TInput, handler: H): Ma<TCtx, MergeRoute<TRoutes, RouteKey<"POST", TPath>, ResolveOutput<H, TInput["response"]>, TInput, ResolveErrors<TInput>>>
  post(p: string, a: unknown, b?: unknown): unknown { return this._add("POST", p, a, b) }

  put<TPath extends string, H extends (c: Context<TCtx>) => unknown>(path: TPath, handler: H): Ma<TCtx, MergeRoute<TRoutes, RouteKey<"PUT", TPath>, ExtractOutput<H>>>
  put<TPath extends string, TInput extends InputSchema, H extends (c: Context<TCtx, TInput, ResolvedResponse<TInput>>) => unknown>(path: TPath, options: TInput, handler: H): Ma<TCtx, MergeRoute<TRoutes, RouteKey<"PUT", TPath>, ResolveOutput<H, TInput["response"]>, TInput, ResolveErrors<TInput>>>
  put(p: string, a: unknown, b?: unknown): unknown { return this._add("PUT", p, a, b) }

  delete<TPath extends string, H extends (c: Context<TCtx>) => unknown>(path: TPath, handler: H): Ma<TCtx, MergeRoute<TRoutes, RouteKey<"DELETE", TPath>, ExtractOutput<H>>>
  delete<TPath extends string, TInput extends InputSchema, H extends (c: Context<TCtx, TInput, ResolvedResponse<TInput>>) => unknown>(path: TPath, options: TInput, handler: H): Ma<TCtx, MergeRoute<TRoutes, RouteKey<"DELETE", TPath>, ResolveOutput<H, TInput["response"]>, TInput, ResolveErrors<TInput>>>
  delete(p: string, a: unknown, b?: unknown): unknown { return this._add("DELETE", p, a, b) }

  patch<TPath extends string, H extends (c: Context<TCtx>) => unknown>(path: TPath, handler: H): Ma<TCtx, MergeRoute<TRoutes, RouteKey<"PATCH", TPath>, ExtractOutput<H>>>
  patch<TPath extends string, TInput extends InputSchema, H extends (c: Context<TCtx, TInput, ResolvedResponse<TInput>>) => unknown>(path: TPath, options: TInput, handler: H): Ma<TCtx, MergeRoute<TRoutes, RouteKey<"PATCH", TPath>, ResolveOutput<H, TInput["response"]>, TInput, ResolveErrors<TInput>>>
  patch(p: string, a: unknown, b?: unknown): unknown { return this._add("PATCH", p, a, b) }

  head<TPath extends string, H extends (c: Context<TCtx>) => unknown>(path: TPath, handler: H): Ma<TCtx, MergeRoute<TRoutes, RouteKey<"HEAD", TPath>, ExtractOutput<H>>>
  head<TPath extends string, TInput extends InputSchema, H extends (c: Context<TCtx, TInput, ResolvedResponse<TInput>>) => unknown>(path: TPath, options: TInput, handler: H): Ma<TCtx, MergeRoute<TRoutes, RouteKey<"HEAD", TPath>, ResolveOutput<H, TInput["response"]>, TInput, ResolveErrors<TInput>>>
  head(p: string, a: unknown, b?: unknown): unknown { return this._add("HEAD", p, a, b) }

  options<TPath extends string, H extends (c: Context<TCtx>) => unknown>(path: TPath, handler: H): Ma<TCtx, MergeRoute<TRoutes, RouteKey<"OPTIONS", TPath>, ExtractOutput<H>>>
  options<TPath extends string, TInput extends InputSchema, H extends (c: Context<TCtx, TInput, ResolvedResponse<TInput>>) => unknown>(path: TPath, options: TInput, handler: H): Ma<TCtx, MergeRoute<TRoutes, RouteKey<"OPTIONS", TPath>, ResolveOutput<H, TInput["response"]>, TInput, ResolveErrors<TInput>>>
  options(p: string, a: unknown, b?: unknown): unknown { return this._add("OPTIONS", p, a, b) }

  // -------------------------------------------------------------------------
  // Context derivation — runs a function per request, result merged into ctx
  // -------------------------------------------------------------------------

  derive<TNew extends Record<string, unknown>>(
    fn: (c: Context<TCtx>) => TNew | Promise<TNew>,
  ): Ma<MergeCtx<TCtx, TNew>, TRoutes> {
    this._derives.push(fn as (c: Context) => unknown)
    return this as unknown as Ma<MergeCtx<TCtx, TNew>, TRoutes>
  }

  // -------------------------------------------------------------------------
  // Type-narrowing guard — asserts a condition, narrows TCtx downstream
  // -------------------------------------------------------------------------

  guard<TNarrow extends Record<string, unknown>>(
    fn: (c: Context<TCtx>) => void | Response | Promise<void | Response>,
  ): Ma<MergeCtx<TCtx, TNarrow>, TRoutes> {
    this._guards.push(fn as GuardHook)
    return this as unknown as Ma<MergeCtx<TCtx, TNarrow>, TRoutes>
  }

  // -------------------------------------------------------------------------
  // Plugin composition — apply a function that transforms the app
  // -------------------------------------------------------------------------

  use<TNewCtx extends ContextState, TNewRoutes extends RouteMap>(
    fn: (app: Ma<TCtx, TRoutes>) => Ma<TNewCtx, TNewRoutes>,
  ): Ma<TNewCtx, TNewRoutes> {
    return (fn as (app: Ma) => Ma)(this) as unknown as Ma<TNewCtx, TNewRoutes>
  }

  // -------------------------------------------------------------------------
  // Static decoration — set once at startup, zero per-request overhead
  // -------------------------------------------------------------------------

  decorate<K extends string, V>(key: K, value: V): Ma<MergeCtx<TCtx, { [P in K]: V }>, TRoutes> {
    this._decorations[key] = value
    return this as unknown as Ma<MergeCtx<TCtx, { [P in K]: V }>, TRoutes>
  }

  // -------------------------------------------------------------------------
  // Environment validation — validates process.env at startup, zero per-request cost
  // -------------------------------------------------------------------------

  env<TSchema extends TObject>(
    schema: TSchema,
  ): Ma<MergeCtx<TCtx, { env: Static<TSchema> }>, TRoutes> {
    const validator = TypeCompiler.Compile(schema)
    if (!validator.Check(process.env)) {
      const errors = Array.from(validator.Errors(process.env))
        .map((e) => `  ${e.path}: ${e.message}`)
        .join("\n")
      throw new Error(`Environment validation failed:\n${errors}`)
    }
    this._decorations["env"] = process.env as Static<TSchema>
    return this as unknown as Ma<MergeCtx<TCtx, { env: Static<TSchema> }>, TRoutes>
  }

  // -------------------------------------------------------------------------
  // Route grouping — prefix routes, supports nesting
  // -------------------------------------------------------------------------

  group<TPrefix extends string, TGroupRoutes extends RouteMap>(
    prefix: TPrefix,
    fn: (app: Ma<TCtx, {}>) => Ma<TCtx, TGroupRoutes>,
  ): Ma<TCtx, MergeGroupRoutes<TRoutes, TPrefix, TGroupRoutes>> {
    const groupMa = new Ma<TCtx, {}>()
    // Inherit parent guards so group routes get them at registration time
    groupMa._guards = [...this._guards]
    fn(groupMa as unknown as Ma<TCtx, {}>)

    for (const reg of groupMa._registrations) {
      const fullPath = prefix + reg.path
      this._registrations.push({ ...reg, path: fullPath })
      this._router.add(reg.method, fullPath, reg.compiled)
    }

    return this as unknown as Ma<TCtx, MergeGroupRoutes<TRoutes, TPrefix, TGroupRoutes>>
  }

  // -------------------------------------------------------------------------
  // Custom 404 handler
  // -------------------------------------------------------------------------

  notFound(handler: (c: Context<TCtx>) => Response | Promise<Response>): this {
    this._notFound = handler as (c: Context) => Response | Promise<Response>
    return this
  }

  // -------------------------------------------------------------------------
  // WebSocket — bidirectional typed messages
  // -------------------------------------------------------------------------

  /** Resolve the ws socket type: typed send when schema provided, raw otherwise. */
  ws<TPath extends string, TReceive extends TSchema = never, TSend extends TSchema = never>(
    path: TPath,
    handlers: {
      receive?: TReceive
      send?: TSend
      open?: (
        ws: [TSend] extends [never] ? WsSocket : TypedWsSocket<Static<TSend>>,
        ctx: Context<TCtx>,
      ) => void | Promise<void>
      message?: (
        ws: [TSend] extends [never] ? WsSocket : TypedWsSocket<Static<TSend>>,
        data: [TReceive] extends [never] ? unknown : Static<TReceive>,
        ctx: Context<TCtx>,
      ) => void | Promise<void>
      close?: (
        ws: [TSend] extends [never] ? WsSocket : TypedWsSocket<Static<TSend>>,
        code: number,
        reason: string,
        ctx: Context<TCtx>,
      ) => void | Promise<void>
    },
  ): this {
    const config: WsRouteConfig = {
      receiveValidator: handlers.receive ? TypeCompiler.Compile(handlers.receive) : null,
      typedSend: !!handlers.send,
      open: handlers.open as WsRouteConfig["open"],
      message: handlers.message as WsRouteConfig["message"],
      close: handlers.close as WsRouteConfig["close"],
    }
    this._wsRouter.add("GET" as Method, path, config)
    return this
  }

  /** @internal — used by adapters to find a WS route by path. */
  findWs(path: string): RouteMatch | null {
    return this._wsRouter.find("GET" as Method, path)
  }

  /**
   * @internal — builds a typed context for the given request and params.
   * Used by adapters during WebSocket upgrades (no body parsing needed).
   */
  async buildContext(req: Request, params: Record<string, string>): Promise<Context> {
    const url = new URL(req.url)
    const query: Record<string, string> = {}
    url.searchParams.forEach((v, k) => { query[k] = v })

    const ctx = new Context({ req, params, body: null, query, state: { ...this._decorations } })

    for (const fn of this._derives) {
      const derived = await (fn as (c: Context) => Record<string, unknown> | Promise<Record<string, unknown>>)(ctx)
      if (derived !== null && typeof derived === "object") {
        for (const key of Object.keys(derived)) ctx.set(key, derived[key])
      }
    }

    return ctx
  }

  // -------------------------------------------------------------------------
  // OpenAPI spec generation
  // -------------------------------------------------------------------------

  openapi(info: { title: string; version: string; description?: string }): Record<string, unknown> {
    const paths: Record<string, Record<string, unknown>> = {}

    for (const reg of this._registrations) {
      // Convert :param → {param} for OpenAPI
      const oaPath = reg.path.replace(/:(\w+)/g, "{$1}")
      const method = reg.method.toLowerCase()
      const opts = reg.options

      if (!paths[oaPath]) paths[oaPath] = {}

      const operation: Record<string, unknown> = {}

      // Path parameters
      if (opts?.params) {
        const schema = opts.params as TSchema
        const props = (schema as Record<string, unknown>)["properties"] as Record<string, unknown> | undefined
        if (props) {
          operation["parameters"] = Object.entries(props).map(([name, propSchema]) => ({
            name,
            in: "path",
            required: true,
            schema: stripTypebox(propSchema as Record<string, unknown>),
          }))
        }
      }

      // Query parameters
      if (opts?.query) {
        const schema = opts.query as TSchema
        const props = (schema as Record<string, unknown>)["properties"] as Record<string, unknown> | undefined
        const required = ((schema as Record<string, unknown>)["required"] as string[]) ?? []
        if (props) {
          const queryParams = Object.entries(props).map(([name, propSchema]) => ({
            name,
            in: "query",
            required: required.includes(name),
            schema: stripTypebox(propSchema as Record<string, unknown>),
          }))
          operation["parameters"] = [
            ...((operation["parameters"] as unknown[]) ?? []),
            ...queryParams,
          ]
        }
      }

      // Request body
      if (opts?.body) {
        operation["requestBody"] = {
          required: true,
          content: {
            "application/json": {
              schema: stripTypebox(opts.body as unknown as Record<string, unknown>),
            },
          },
        }
      }

      // Responses
      const responses: Record<string, unknown> = {}

      if (opts?.response) {
        responses["200"] = {
          description: "Successful response",
          content: {
            "application/json": {
              schema: stripTypebox(opts.response as unknown as Record<string, unknown>),
            },
          },
        }
      } else {
        responses["200"] = { description: "Successful response" }
      }

      // Error responses
      if (opts?.errors) {
        for (const [status, schema] of Object.entries(opts.errors)) {
          responses[status] = {
            description: `Error ${status}`,
            content: {
              "application/json": {
                schema: stripTypebox(schema as unknown as Record<string, unknown>),
              },
            },
          }
        }
      }

      operation["responses"] = responses
      paths[oaPath][method] = operation
    }

    return {
      openapi: "3.1.0",
      info,
      paths,
    }
  }

  // -------------------------------------------------------------------------
  // Global hooks
  // -------------------------------------------------------------------------

  onRequest(hook: GuardHook): this { this._hooks.onRequest.push(hook); return this }
  onParse(hook: ParseHook): this { this._hooks.onParse.push(hook); return this }
  onTransform(hook: TransformHook): this { this._hooks.onTransform.push(hook); return this }
  onBeforeHandle(hook: GuardHook): this { this._hooks.onBeforeHandle.push(hook); return this }
  onAfterHandle(hook: AfterHandleHook): this { this._hooks.onAfterHandle.push(hook); return this }
  onError(hook: ErrorHook): this { this._hooks.onError.push(hook); return this }
  onResponse(hook: ResponseHook): this { this._hooks.onResponse.push(hook); return this }

  // -------------------------------------------------------------------------
  // Request handling
  // -------------------------------------------------------------------------

  async handle(req: Request): Promise<Response> {
    const url = new URL(req.url)
    const method = req.method.toUpperCase() as Method
    const path = url.pathname

    const match = this._router.find(method, path)

    if (match === null) {
      if (this._notFound) {
        const ctx = new Context({ req, params: {}, body: null, query: {}, state: { ...this._decorations } })
        for (const fn of this._derives) {
          const derived = await (fn as (c: Context) => Record<string, unknown> | Promise<Record<string, unknown>>)(ctx)
          if (derived !== null && typeof derived === "object") {
            for (const key of Object.keys(derived)) ctx.set(key, derived[key])
          }
        }
        return this._notFound(ctx)
      }
      return new Response("Not Found", { status: 404 })
    }

    const route = match.handler as CompiledRoute

    // Decode percent-encoded path params (e.g. "hello%20world" → "hello world")
    const params: Record<string, string> = {}
    for (const [k, v] of Object.entries(match.params)) {
      try { params[k] = decodeURIComponent(v) } catch { params[k] = v }
    }

    // Parse query string
    const query: Record<string, string> = {}
    url.searchParams.forEach((v, k) => { query[k] = v })

    // Parse body — JSON, URL-encoded form, or multipart
    let body: unknown = null
    if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
      const ct = req.headers.get("content-type") ?? ""
      if (ct.includes("application/json")) {
        try {
          body = await req.json()
        } catch {
          return new Response("Malformed JSON", { status: 400 })
        }
      } else if (ct.includes("application/x-www-form-urlencoded") || ct.includes("multipart/form-data")) {
        try {
          const fd = await req.formData()
          const obj: Record<string, unknown> = {}
          fd.forEach((value, key) => {
            if (key in obj) {
              const existing = obj[key]
              obj[key] = Array.isArray(existing) ? [...existing, value] : [existing, value]
            } else {
              obj[key] = value
            }
          })
          body = obj
        } catch {
          return new Response("Malformed form data", { status: 400 })
        }
      }
    }

    // Validate inputs against compiled TypeBox schemas.
    // Return structured JSON so callers can pinpoint exactly which field failed.
    if (route.params !== null && !route.params.Check(params)) {
      return validationError("params", route.params.Errors(params))
    }
    if (route.body !== null && !route.body.Check(body)) {
      return validationError("body", route.body.Errors(body))
    }
    if (route.query !== null && !route.query.Check(query)) {
      return validationError("query", route.query.Errors(query))
    }

    // Build context — seed state with static decorations first
    const ctx = new Context({
      req,
      params,
      body,
      query,
      state: { ...this._decorations },
    })

    // Run derive functions in registration order
    for (const fn of this._derives) {
      const derived = await (fn as (c: Context) => Record<string, unknown> | Promise<Record<string, unknown>>)(ctx)
      if (derived !== null && typeof derived === "object") {
        for (const key of Object.keys(derived)) {
          ctx.set(key, derived[key])
        }
      }
    }

    // Merge global hooks with per-route hooks (per-route run after global)
    const hooks = mergeHooks(this._hooks, route.hooks)

    // Execute lifecycle pipeline
    const response = await execute(ctx, route.handler, hooks)

    // Maly any Set-Cookie headers queued by the handler
    for (const { name, value, options } of ctx.pendingCookies) {
      response.headers.append("set-cookie", serializeCookie(name, value, options))
    }

    return response
  }
}

/** Extract the context state type from an Ma instance. */
type InferContext<T extends Ma<ContextState, RouteMap>> = T["_ctx"]

export { Ma, type InferContext }
