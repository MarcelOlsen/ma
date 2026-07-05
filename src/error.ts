/**
 * Throwable HTTP error — the untyped escape hatch for failing from anywhere:
 * handlers, guards, derives, plugins.
 *
 * Resolution order: onError hooks get first refusal; an unhandled HttpError
 * then becomes its own response. The optional body decides the shape:
 *
 *     throw new HttpError(401)                          // 401, "HTTP 401" text
 *     throw new HttpError(403, "no entry")              // 403, text body
 *     throw new HttpError(422, { reason: "bad state" }) // 422, JSON body
 *
 * For error payloads type-checked against a declared schema, prefer c.error().
 */
export class HttpError extends Error {
  readonly status: number
  readonly body: unknown

  constructor(status: number, body?: unknown) {
    super(typeof body === "string" ? body : `HTTP ${status}`)
    this.name = "HttpError"
    this.status = status
    this.body = body
  }

  toResponse(): Response {
    if (this.body === undefined || typeof this.body === "string") {
      return new Response(this.message, { status: this.status })
    }
    return Response.json(this.body, { status: this.status })
  }
}
