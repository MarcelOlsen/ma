import type { TSchema } from "@sinclair/typebox"
import type { HookSet } from "../core/lifecycle"

/**
 * Input schema definition for a route.
 * Each field is an optional TypeBox schema.
 * `hooks` scopes lifecycle hooks to this route only.
 */
export interface InputSchema {
  params?: TSchema
  body?: TSchema
  query?: TSchema
  response?: TSchema
  hooks?: Partial<HookSet>
  /** Typed error responses — each key is an HTTP status code, value is the body schema. */
  errors?: { [status: number]: TSchema }
}

/**
 * Route options passed alongside a handler.
 */
export interface RouteOptions<TInput extends InputSchema = InputSchema> {
  params?: TInput["params"]
  body?: TInput["body"]
  query?: TInput["query"]
  response?: TInput["response"]
}
