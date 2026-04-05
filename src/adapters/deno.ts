/**
 * Deno adapter — thin shim over Deno.serve().
 */

import type { Ma } from "../core/app"

declare const Deno: {
  serve(
    options: { port: number; hostname: string },
    handler: (req: Request) => Response | Promise<Response>,
  ): { port: number; hostname: string }
}

interface DenoServeOptions {
  port?: number
  hostname?: string
}

function serve(app: Ma, options: DenoServeOptions = {}) {
  const port = options.port ?? 3000
  const hostname = options.hostname ?? "0.0.0.0"

  return Deno.serve({ port, hostname }, (req) => app.handle(req))
}

export { serve, type DenoServeOptions }
