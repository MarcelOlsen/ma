import type { ContextState, ErrorResponse, TypedResponse } from "./types"

export interface CookieOptions {
  domain?: string
  expires?: Date
  httpOnly?: boolean
  maxAge?: number
  path?: string
  sameSite?: "strict" | "lax" | "none"
  secure?: boolean
}

export interface ContextInit {
  req: Request
  url: URL
  params: unknown
  query: unknown
  body: unknown
  state: Record<string, unknown>
}

/**
 * Per-request context — the only argument handlers receive. Everything on it
 * is parsed input (`params`/`query`/`body`), accumulated state (`get`/`set`),
 * or a response helper (`json`/`text`/`html`/`redirect`/`error`).
 *
 * The generic parameters are filled in by the route methods on Ma from the
 * path literal, the schemas, and the derive/guard chain; handlers never name
 * them explicitly.
 */
export class Context<
  TState extends ContextState = ContextState,
  TParams = Record<string, string>,
  TQuery = Record<string, string>,
  TBody = unknown,
  TErrors extends Record<number, unknown> = Record<never, never>,
> {
  readonly req: Request
  readonly url: URL
  /** Path params — typed from the path pattern, or from the params schema when given. */
  readonly params: TParams
  /** Query params — plain strings unless a query schema transforms them. */
  readonly query: TQuery
  /** Parsed request body — typed from the body schema when given. */
  readonly body: TBody
  /** @internal headers appended to the outgoing response (e.g. set-cookie). */
  readonly outHeaders: [string, string][] = []

  #state: Record<string, unknown>
  #cookies: Record<string, string> | null = null

  constructor(init: ContextInit) {
    this.req = init.req
    this.url = init.url
    this.params = init.params as TParams
    this.query = init.query as TQuery
    this.body = init.body as TBody
    this.#state = init.state
  }

  get method(): string {
    return this.req.method
  }

  get path(): string {
    return this.url.pathname
  }

  /**
   * Read state accumulated by .decorate(), .derive(), and guard narrowings —
   * fully typed against everything registered before this route.
   */
  get<K extends keyof TState & string>(key: K): TState[K] {
    return this.#state[key] as TState[K]
  }

  /**
   * Write request-scoped state. Untyped escape hatch — if you reach for this
   * often, a .derive() on the app is usually the better home for the value.
   */
  set(key: string, value: unknown): void {
    this.#state[key] = value
  }

  /** Request header shorthand: c.header("authorization") ≡ c.req.headers.get(...). */
  header(name: string): string | null {
    return this.req.headers.get(name)
  }

  /**
   * Read a request cookie. Parsed lazily from the `cookie` header on first
   * access and cached for the request; quoted values are unquoted and
   * percent-encoding is decoded.
   */
  cookie(name: string): string | undefined {
    this.#cookies ??= parseCookies(this.req.headers.get("cookie") ?? "")
    return this.#cookies[name]
  }

  /**
   * Queue a `set-cookie` header for the outgoing response. Applied to
   * whatever response the request ends up producing — including raw
   * Responses you construct yourself and error responses. Each call adds
   * its own header, as the spec requires.
   */
  setCookie(name: string, value: string, options?: CookieOptions): void {
    this.outHeaders.push(["set-cookie", serializeCookie(name, value, options)])
  }

  /**
   * JSON response branded with its body type — the brand is what lets the
   * client infer `data` when a handler returns c.json(...) instead of a
   * plain value. Use the init for status and headers:
   *
   *     return c.json(user, { status: 201, headers: { "x-total": "42" } })
   */
  json<T>(data: T, init?: ResponseInit): TypedResponse<T> {
    return Response.json(data, init) as TypedResponse<T>
  }

  /** text/plain response, branded as string output for client inference. */
  text(data: string, init?: ResponseInit): TypedResponse<string> {
    return withContentType(data, "text/plain; charset=utf-8", init) as TypedResponse<string>
  }

  /** text/html response, branded as string output for client inference. */
  html(data: string, init?: ResponseInit): TypedResponse<string> {
    return withContentType(data, "text/html; charset=utf-8", init) as TypedResponse<string>
  }

  /** Redirect via the `location` header. 302 unless you say otherwise. */
  redirect(location: string, status = 302): Response {
    return new Response(null, { status, headers: { location } })
  }

  /**
   * Typed error response. Only statuses declared in the route's `errors`
   * are accepted, and the payload is type-checked against that status's
   * schema — you cannot return a 404 body that doesn't match your 404 schema.
   *
   * Returns (rather than throws) so control flow stays visible; the return
   * type is excluded from the route's success output automatically:
   *
   *     if (!user) return c.error(404, { message: "no such user" })
   *
   * For undeclared/out-of-band failures, throw HttpError instead.
   */
  error<S extends keyof TErrors & number>(
    status: S,
    data: TErrors[S],
  ): ErrorResponse<S, TErrors[S]> {
    return Response.json(data, { status }) as ErrorResponse<S, TErrors[S]>
  }
}

function withContentType(body: string, contentType: string, init?: ResponseInit): Response {
  const headers = new Headers(init?.headers)
  if (!headers.has("content-type")) headers.set("content-type", contentType)
  return new Response(body, { ...init, headers })
}

function parseCookies(header: string): Record<string, string> {
  const cookies: Record<string, string> = {}
  for (const part of header.split(";")) {
    const eq = part.indexOf("=")
    if (eq === -1) continue
    const name = part.slice(0, eq).trim()
    let value = part.slice(eq + 1).trim()
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
    try {
      cookies[name] = decodeURIComponent(value)
    } catch {
      cookies[name] = value
    }
  }
  return cookies
}

const SAME_SITE = { strict: "Strict", lax: "Lax", none: "None" } as const

function serializeCookie(name: string, value: string, options: CookieOptions = {}): string {
  let cookie = `${name}=${encodeURIComponent(value)}`
  if (options.maxAge !== undefined) cookie += `; Max-Age=${options.maxAge}`
  if (options.expires) cookie += `; Expires=${options.expires.toUTCString()}`
  if (options.domain) cookie += `; Domain=${options.domain}`
  if (options.path) cookie += `; Path=${options.path}`
  if (options.sameSite) cookie += `; SameSite=${SAME_SITE[options.sameSite]}`
  if (options.httpOnly) cookie += "; HttpOnly"
  if (options.secure) cookie += "; Secure"
  return cookie
}
