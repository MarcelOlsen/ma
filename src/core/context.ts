/**
 * Concrete Context implementation.
 *
 * Carries derived state (from .derive()), parsed inputs (params/body/query
 * from TypeBox schemas), and the raw Request. Response methods brand the
 * return value so ExtractOutput can recover T downstream.
 */

import type { TypedResponse } from "../types/response"
import type { ContextState } from "../types/context"
import type { InputSchema } from "../types/schema"
import { parseCookies, type CookieOptions } from "./cookies"
import type { TObject, Static } from "@sinclair/typebox"

export interface SseEmitOptions {
  /** SSE event name — client listens with addEventListener(event, ...) */
  event?: string
  /** SSE message id — lets clients resume from last seen id */
  id?: string
}

type SseEmitFn<T> = (data: T, options?: SseEmitOptions) => void
type SseFn<T> = (emit: SseEmitFn<T>) => void | Promise<void>

interface ContextInit {
  req: Request
  params: Record<string, string>
  body: unknown
  query: Record<string, string>
  state: Record<string, unknown>
}

class Context<
  TCtx extends ContextState = ContextState,
  TInput extends InputSchema = InputSchema,
  TResponse = unknown,
> {
  readonly req: Request
  private readonly _params: Record<string, string>
  private _body: unknown
  private readonly _query: Record<string, string>
  private readonly _state: Record<string, unknown>
  private readonly _pendingCookies: Array<{ name: string; value: string; options: CookieOptions }> = []

  constructor(init: ContextInit) {
    this.req = init.req
    this._params = init.params
    this._body = init.body
    this._query = init.query
    this._state = init.state
  }

  // ---------------------------------------------------------------------------
  // Derived context
  // ---------------------------------------------------------------------------

  get<K extends string & keyof TCtx>(key: K): TCtx[K] {
    return this._state[key] as TCtx[K]
  }

  set<K extends string>(key: K, value: unknown): void {
    this._state[key] = value
  }

  // ---------------------------------------------------------------------------
  // Parsed inputs — typed via generics from the route's TypeBox schemas
  // ---------------------------------------------------------------------------

  get params(): TInput["params"] extends import("@sinclair/typebox").TSchema
    ? import("@sinclair/typebox").Static<TInput["params"]>
    : Record<string, string> {
    return this._params as never
  }

  get body(): TInput["body"] extends import("@sinclair/typebox").TSchema
    ? import("@sinclair/typebox").Static<TInput["body"]>
    : unknown {
    return this._body as never
  }

  get query(): TInput["query"] extends import("@sinclair/typebox").TSchema
    ? import("@sinclair/typebox").Static<TInput["query"]>
    : Record<string, string> {
    return this._query as never
  }

  // ---------------------------------------------------------------------------
  // Response methods — each brands the Response with TypedResponse<T>
  // ---------------------------------------------------------------------------

  json<T extends TResponse>(data: T, init?: ResponseInit): TypedResponse<T> {
    return new Response(JSON.stringify(data), {
      ...init,
      headers: {
        "content-type": "application/json; charset=utf-8",
        ...init?.headers,
      },
    }) as TypedResponse<T>
  }

  text(data: string, init?: ResponseInit): TypedResponse<string> {
    return new Response(data, {
      ...init,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        ...init?.headers,
      },
    }) as TypedResponse<string>
  }

  html(data: string, init?: ResponseInit): TypedResponse<string> {
    return new Response(data, {
      ...init,
      headers: {
        "content-type": "text/html; charset=utf-8",
        ...init?.headers,
      },
    }) as TypedResponse<string>
  }

  // SSE overload 1: no schema — emit accepts any value
  sse(fn: SseFn<unknown>): Response
  // SSE overload 2: TypeBox schema — emit is typed to Static<TSchema>
  sse<TSchema extends TObject>(schema: TSchema, fn: SseFn<Static<TSchema>>): Response
  sse(schemaOrFn: TObject | SseFn<unknown>, fn?: SseFn<unknown>): Response {
    const handler: SseFn<unknown> = typeof schemaOrFn === "function" ? schemaOrFn : fn!
    const encoder = new TextEncoder()

    const stream = new ReadableStream({
      start(controller) {
        const emit: SseEmitFn<unknown> = (data, options) => {
          let chunk = ""
          if (options?.id) chunk += `id: ${options.id}\n`
          if (options?.event) chunk += `event: ${options.event}\n`
          chunk += `data: ${JSON.stringify(data)}\n\n`
          controller.enqueue(encoder.encode(chunk))
        }

        Promise.resolve(handler(emit)).then(
          () => controller.close(),
          (err) => controller.error(err),
        )
      },
    })

    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
        "connection": "keep-alive",
      },
    })
  }

  redirect(url: string, status: 301 | 302 | 303 | 307 | 308 = 302): Response {
    return new Response(null, {
      status,
      headers: { location: url },
    })
  }

  // ---------------------------------------------------------------------------
  // Convenience
  // ---------------------------------------------------------------------------

  get method(): string {
    return this.req.method
  }

  get url(): URL {
    return new URL(this.req.url)
  }

  get path(): string {
    return this.url.pathname
  }

  header(name: string): string | null {
    return this.req.headers.get(name)
  }

  status(code: number, body?: string | null, init?: ResponseInit): Response {
    return new Response(body ?? null, { ...init, status: code })
  }

  // ---------------------------------------------------------------------------
  // Cookies
  // ---------------------------------------------------------------------------

  /** Read a cookie value from the incoming request. */
  cookie(name: string): string | undefined {
    return parseCookies(this.req.headers.get("cookie"))[name]
  }

  /** Queue a Set-Cookie header to be appended to the outgoing response. */
  setCookie(name: string, value: string, options: CookieOptions = {}): void {
    this._pendingCookies.push({ name, value, options })
  }

  /** @internal — read by Ma.handle() to apply Set-Cookie headers. */
  get pendingCookies(): ReadonlyArray<{ name: string; value: string; options: CookieOptions }> {
    return this._pendingCookies
  }
}

export { Context, type ContextInit }
