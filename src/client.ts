import type { Client, ClientOptions, ContextState, RouteMap } from "./types"

const METHOD_NAMES = new Set(["get", "post", "put", "delete", "patch", "head", "options"])

interface AppLike {
  _ctx: ContextState
  _routes: RouteMap
  handle(req: Request): Promise<Response>
}

interface CallArgs {
  query?: Record<string, unknown>
  body?: unknown
  headers?: Record<string, string>
  [param: string]: unknown
}

/**
 * Typed RPC client, built from nothing but the app's route map type.
 *
 *     mc<typeof app>("http://localhost:3000")  // over the network
 *     mc(app)                                  // in-process, straight into app.handle() — tests
 *
 * Navigation mirrors the path: static segments by property, params by
 * bracket, methods terminate the chain:
 *
 *     await client.users[":id"].get({ id: "1" })
 *     await client.users.post({ body: { name: "Alice" } })
 *
 * Every call resolves — HTTP failures are values ({ ok: false, status, data }),
 * never exceptions; only network failures reject. Bodies are always consumed
 * and parsed (JSON by content type, text otherwise) — this is a JSON-API
 * client, not a streaming one.
 *
 * Encoding: path params are URL-escaped; query arrays append per element and
 * undefined values are skipped; body is JSON; per-call headers win over
 * per-client defaults.
 */
export function mc<T extends AppLike>(app: T, options?: ClientOptions): Client<T["_routes"]>
export function mc<T extends AppLike>(
  baseUrl: string,
  options?: ClientOptions,
): Client<T["_routes"]>
export function mc(target: AppLike | string, options: ClientOptions = {}): unknown {
  const send =
    typeof target === "string" ? (req: Request) => fetch(req) : (req: Request) => target.handle(req)
  const base = typeof target === "string" ? target.replace(/\/+$/, "") : "http://ma.internal"

  const call = async (method: string, segments: string[], args: CallArgs = {}) => {
    const { query, body, headers, ...params } = args
    let path = ""
    for (const segment of segments) {
      path += segment.startsWith(":")
        ? `/${encodeURIComponent(String(params[segment.slice(1)]))}`
        : `/${segment}`
    }
    const url = new URL(base + (path === "" ? "/" : path))
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined) continue
        if (Array.isArray(value)) for (const v of value) url.searchParams.append(key, String(v))
        else url.searchParams.set(key, String(value))
      }
    }

    const init: RequestInit = {
      method: method.toUpperCase(),
      headers: { ...options.headers, ...headers },
    }
    if (body !== undefined) {
      init.body = JSON.stringify(body)
      init.headers = { "content-type": "application/json", ...options.headers, ...headers }
    }

    const res = await send(new Request(url, init))
    const contentType = res.headers.get("content-type") ?? ""
    const data: unknown = contentType.includes("application/json")
      ? await res.json()
      : await res.text()
    return { ok: res.ok, status: res.status, data, headers: res.headers }
  }

  const proxy = (segments: string[]): unknown =>
    new Proxy(() => {}, {
      get(_, prop) {
        // "then" would make the proxy thenable and hang any accidental `await client.x`
        if (typeof prop !== "string" || prop === "then") return undefined
        if (METHOD_NAMES.has(prop)) {
          return (args?: CallArgs) => call(prop, segments, args)
        }
        return proxy([...segments, prop])
      },
    })

  return proxy([])
}
