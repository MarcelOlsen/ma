const STATUS_TEXTS: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  402: "Payment Required",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  406: "Not Acceptable",
  408: "Request Timeout",
  409: "Conflict",
  410: "Gone",
  411: "Length Required",
  412: "Precondition Failed",
  413: "Content Too Large",
  415: "Unsupported Media Type",
  422: "Unprocessable Entity",
  425: "Too Early",
  426: "Upgrade Required",
  429: "Too Many Requests",
  451: "Unavailable For Legal Reasons",
  500: "Internal Server Error",
  501: "Not Implemented",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
}

/**
 * Throw from any handler or hook to produce an HTTP error response.
 *
 *   throw new HTTPException(404)
 *   throw new HTTPException(403, { message: "Insufficient scope" })
 *   throw new HTTPException(400, {
 *     response: Response.json({ error: "bad input" }, { status: 400 })
 *   })
 *
 * If no onError hook handles it, toResponse() is called automatically.
 */
export class HTTPException extends Error {
  readonly status: number
  private readonly _response: Response | undefined
  private readonly _json: unknown

  constructor(
    status: number,
    options?: { message?: string; response?: Response; json?: unknown },
  ) {
    super(options?.message ?? STATUS_TEXTS[status] ?? `HTTP ${status}`)
    this.name = "HTTPException"
    this.status = status
    this._response = options?.response
    this._json = options?.json
  }

  /**
   * Produce the HTTP response for this exception.
   * - If a `json` payload was provided, returns `application/json`.
   * - If a custom `Response` was provided, returns it as-is.
   * - Otherwise returns plain-text with the status code.
   */
  toResponse(): Response {
    if (this._json !== undefined) return Response.json(this._json, { status: this.status })
    return this._response ?? new Response(this.message, { status: this.status })
  }
}
