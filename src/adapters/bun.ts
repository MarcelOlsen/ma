/**
 * Bun adapter — thin shim over Bun.serve().
 * Handles both HTTP requests and WebSocket upgrades.
 */

import type { Ma, WsRouteConfig, WsSocket } from "../core/app"
import type { Context } from "../core/context"

interface BunServeOptions {
  port?: number
  hostname?: string
}

type WsData = {
  ctx: Context
  config: WsRouteConfig
}

/**
 * Wrap a raw Bun ServerWebSocket with auto-stringify for typed send schemas.
 * When typedSend is true, objects are JSON.stringified automatically.
 */
function wrapWs(raw: Bun.ServerWebSocket<WsData>, typedSend: boolean): WsSocket {
  if (!typedSend) return raw as WsSocket
  return {
    send(data: unknown) {
      if (typeof data === "string" || data instanceof ArrayBuffer || data instanceof Uint8Array) {
        raw.send(data)
      } else {
        raw.send(JSON.stringify(data))
      }
    },
    close(code?: number, reason?: string) { raw.close(code, reason) },
    get readyState() { return raw.readyState },
  }
}

function serve(app: Ma, options: BunServeOptions = {}) {
  const port = options.port ?? 3000
  const hostname = options.hostname ?? "0.0.0.0"

  return Bun.serve<WsData>({
    port,
    hostname,

    async fetch(req, server) {
      // Check for WebSocket upgrade before regular HTTP handling
      if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
        const url = new URL(req.url)
        const wsMatch = app.findWs(url.pathname)

        if (wsMatch) {
          // Decode path params and build context (runs derives)
          const rawParams = wsMatch.params as Record<string, string>
          const params: Record<string, string> = {}
          for (const k of Object.keys(rawParams)) {
            const v = rawParams[k] as string
            try { params[k] = decodeURIComponent(v) } catch { params[k] = v }
          }

          const ctx = await app.buildContext(req, params)
          const upgraded = server.upgrade(req, { data: { ctx, config: wsMatch.handler as WsRouteConfig } })
          if (upgraded) return
        }
      }

      return app.handle(req)
    },

    websocket: {
      open(raw: Bun.ServerWebSocket<WsData>) {
        const ws = wrapWs(raw, raw.data.config.typedSend)
        raw.data.config.open?.(ws, raw.data.ctx)
      },

      message(raw: Bun.ServerWebSocket<WsData>, rawMsg: string | Buffer) {
        let data: unknown = rawMsg
        if (typeof rawMsg === "string") {
          try { data = JSON.parse(rawMsg) } catch { data = rawMsg }
        }

        if (raw.data.config.receiveValidator !== null && !raw.data.config.receiveValidator.Check(data)) {
          raw.close(1008, "Invalid message format")
          return
        }

        const ws = wrapWs(raw, raw.data.config.typedSend)
        raw.data.config.message?.(ws, data, raw.data.ctx)
      },

      close(raw: Bun.ServerWebSocket<WsData>, code: number, reason: string) {
        const ws = wrapWs(raw, raw.data.config.typedSend)
        raw.data.config.close?.(ws, code, reason, raw.data.ctx)
      },
    },
  })
}

export { serve, type BunServeOptions }
