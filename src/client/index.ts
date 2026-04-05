import type { RouteMap } from "../types/route"
import type { Client, ClientOptions } from "../types/client"

const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete", "head", "options"])

/**
 * A fetch-like function: takes URL + RequestInit, returns a Response.
 * Allows swapping real fetch for app.handle() in test mode.
 */
type FetchFn = (url: string, init: RequestInit) => Promise<Response>

/**
 * Build a recursive proxy node that accumulates path segments and param names.
 */
function makeProxy(
  fetchFn: FetchFn,
  base: string,
  path: string,
  params: string[],
  defaultHeaders: Record<string, string>,
): unknown {
  return new Proxy({}, {
    get(_, key: string | symbol) {
      if (typeof key !== "string") return undefined

      // HTTP method → return the fetch function
      if (HTTP_METHODS.has(key)) {
        return async (args?: Record<string, unknown>) => {
          let resolvedPath = path

          // Substitute path params from flat args: { id: "1" } → /users/1
          for (const param of params) {
            const val = args?.[param]
            if (val !== undefined) {
              resolvedPath = resolvedPath.replace(
                new RegExp(`:${param}\\b`, "g"),
                encodeURIComponent(String(val)),
              )
            }
          }

          let url = base + resolvedPath

          const query = args?.["query"] as Record<string, unknown> | undefined
          if (query) {
            const entries = Object.entries(query)
              .filter(([, v]) => v !== undefined && v !== null)
              .map(([k, v]) => [k, String(v)] as [string, string])
            if (entries.length > 0) url += `?${new URLSearchParams(entries).toString()}`
          }

          // Merge headers: defaults < per-request
          const perRequestHeaders = args?.["headers"] as Record<string, string> | undefined
          const headers: Record<string, string> = {
            ...defaultHeaders,
            ...perRequestHeaders,
          }

          const init: RequestInit = { method: key.toUpperCase(), headers }
          const body = args?.["body"]
          if (body !== undefined) {
            headers["content-type"] = "application/json"
            init.body = JSON.stringify(body)
          }

          const res = await fetchFn(url, init)
          const text = await res.text()
          let data: unknown
          try { data = JSON.parse(text) } catch { data = text }
          return {
            ok: res.ok,
            status: res.status,
            headers: res.headers,
            data,
            json: () => Promise.resolve(data),
            text: () => Promise.resolve(text),
          }
        }
      }

      // Path segment navigation — accumulate the segment into path
      const isParam = key.startsWith(":")
      return makeProxy(
        fetchFn,
        base,
        `${path}/${key}`,
        isParam ? [...params, key.slice(1)] : params,
        defaultHeaders,
      )
    },
  })
}

/** Minimal interface so we don't import Ma (avoids circular deps). */
interface AppLike {
  handle(req: Request): Promise<Response>
  _routes: RouteMap
}

/**
 * Construct a typed RPC client.
 *
 * Network mode — uses real fetch:
 *   mc<typeof app>("http://localhost:3000")
 *   mc<typeof app>("http://localhost:3000", { headers: { authorization: "Bearer ..." } })
 *
 * Test mode — calls app.handle() directly, no server needed:
 *   mc(app)
 *   mc(app, { headers: { authorization: "Bearer ..." } })
 *
 * In test mode, types are inferred from the app — no need for `<typeof app>`.
 */
export function mc<TMa extends AppLike>(target: TMa, options?: ClientOptions): Client<TMa["_routes"]>
export function mc<TMa extends { _routes: RouteMap }>(target: string, options?: ClientOptions): Client<TMa["_routes"]>
export function mc(target: string | AppLike, options?: ClientOptions): unknown {
  const defaultHeaders = options?.headers ?? {}

  if (typeof target === "string") {
    const base = target.replace(/\/$/, "")
    return makeProxy(fetch, base, "", [], defaultHeaders)
  }

  // Test mode: build a fetch function that calls app.handle() directly
  const app = target
  const fetchFn: FetchFn = (url, init) => app.handle(new Request(url, init))
  return makeProxy(fetchFn, "http://localhost", "", [], defaultHeaders)
}
