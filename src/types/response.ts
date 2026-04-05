/**
 * TypedResponse brand and ExtractOutput utility.
 */

declare const __brand: unique symbol

export type TypedResponse<T> = Response & { readonly [__brand]: T }

/**
 * Extract the output type from a handler function.
 *
 * Priority order:
 *   1. TypedResponse<T>  — c.json(data), c.text(data), etc. → T
 *   2. bare Response     → unknown  (can't infer body type)
 *   3. plain value       → the value type itself (Elysia-style return)
 */
export type ExtractOutput<H extends (...args: never[]) => unknown> =
  Awaited<ReturnType<H>> extends TypedResponse<infer T>
    ? T
    : Awaited<ReturnType<H>> extends Response
      ? unknown
      : Awaited<ReturnType<H>>
