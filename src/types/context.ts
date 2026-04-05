import type { TSchema } from "@sinclair/typebox"
import type { Static } from "@sinclair/typebox"
import type { InputSchema } from "./schema"
import type { Simplify } from "./utils"

/**
 * The shape of derived context — accumulated via .derive() calls.
 */
export type ContextState = Record<string, unknown>

/**
 * Flat merge of new derived values into context state.
 * Same pattern as MergeRoute — never intersections.
 */
export type MergeCtx<
  TCtx extends ContextState,
  TNew extends Record<string, unknown>,
> = Simplify<{
  [K in keyof TCtx | keyof TNew]: K extends keyof TNew
    ? TNew[K]
    : K extends keyof TCtx
      ? TCtx[K]
      : never
}>

/**
 * Resolved params type: uses Static<TSchema> if a params schema is
 * provided, otherwise falls back to Record<string, string>.
 */
export type ResolvedParams<TInput extends InputSchema> =
  TInput["params"] extends TSchema ? Static<TInput["params"]> : Record<string, string>

/**
 * Resolved body type: uses Static<TSchema> if a body schema is
 * provided, otherwise unknown.
 */
export type ResolvedBody<TInput extends InputSchema> =
  TInput["body"] extends TSchema ? Static<TInput["body"]> : unknown

/**
 * Resolved query type: uses Static<TSchema> if a query schema is
 * provided, otherwise Record<string, string>.
 */
export type ResolvedQuery<TInput extends InputSchema> =
  TInput["query"] extends TSchema ? Static<TInput["query"]> : Record<string, string>

/**
 * Resolved response type: uses Static<TSchema> if a response schema is
 * provided, otherwise unknown (unconstrained).
 */
export type ResolvedResponse<TInput extends InputSchema> =
  TInput["response"] extends TSchema ? Static<TInput["response"]> : unknown
