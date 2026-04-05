/**
 * Hook pipeline. Fixed execution order, explicit async handling.
 *
 * onRequest → onParse → onTransform → onBeforeHandle → [handler]
 * → onAfterHandle → onError → onResponse
 *
 * Any hook can short-circuit by returning a Response directly.
 * onError wraps the entire pipeline. onResponse fires after the
 * response is produced and cannot mutate it.
 */

import type { Context } from "./context"
import { HTTPException } from "./http-exception"

type MaybePromise<T> = T | Promise<T>

/** Hook that can short-circuit by returning a Response. */
type GuardHook = (c: Context) => MaybePromise<Response | void>

/** Body parser hook — returns the parsed body or void for default JSON. */
type ParseHook = (c: Context) => MaybePromise<unknown | void>

/** Transform hook — mutates context, cannot short-circuit. */
type TransformHook = (c: Context) => MaybePromise<void>

/** After-handle hook — can replace the response. */
type AfterHandleHook = (c: Context, response: Response) => MaybePromise<Response | void>

/** Error hook — must produce a response. */
type ErrorHook = (c: Context, error: unknown) => MaybePromise<Response>

/** Post-response hook — for logging etc. Cannot mutate. */
type ResponseHook = (c: Context, response: Response) => MaybePromise<void>

/** The handler itself. */
type Handler = (c: Context) => MaybePromise<Response>

interface HookSet {
  onRequest: GuardHook[]
  onParse: ParseHook[]
  onTransform: TransformHook[]
  onBeforeHandle: GuardHook[]
  onAfterHandle: AfterHandleHook[]
  onError: ErrorHook[]
  onResponse: ResponseHook[]
}

function createHookSet(): HookSet {
  return {
    onRequest: [],
    onParse: [],
    onTransform: [],
    onBeforeHandle: [],
    onAfterHandle: [],
    onError: [],
    onResponse: [],
  }
}

/**
 * Merge two hook sets — local hooks run after global hooks in the same phase.
 */
function mergeHooks(global: HookSet, local: Partial<HookSet>): HookSet {
  return {
    onRequest: [...global.onRequest, ...(local.onRequest ?? [])],
    onParse: [...global.onParse, ...(local.onParse ?? [])],
    onTransform: [...global.onTransform, ...(local.onTransform ?? [])],
    onBeforeHandle: [...global.onBeforeHandle, ...(local.onBeforeHandle ?? [])],
    onAfterHandle: [...global.onAfterHandle, ...(local.onAfterHandle ?? [])],
    onError: [...global.onError, ...(local.onError ?? [])],
    onResponse: [...global.onResponse, ...(local.onResponse ?? [])],
  }
}

/**
 * Run guard hooks in order. Returns a Response if any hook short-circuits.
 */
async function runGuards(hooks: GuardHook[], c: Context): Promise<Response | null> {
  for (const hook of hooks) {
    const result = await hook(c)
    if (result instanceof Response) return result
  }
  return null
}

/**
 * Run the full lifecycle pipeline for a single request.
 */
async function execute(
  c: Context,
  handler: Handler,
  hooks: HookSet,
): Promise<Response> {
  try {
    // onRequest
    const reqGuard = await runGuards(hooks.onRequest, c)
    if (reqGuard) return await fireOnResponse(hooks, c, reqGuard)

    // onParse — first hook that returns a value wins, else default JSON
    for (const hook of hooks.onParse) {
      const parsed = await hook(c)
      if (parsed !== undefined && parsed !== null) {
        c.set("__body", parsed)
        break
      }
    }

    // onTransform
    for (const hook of hooks.onTransform) {
      await hook(c)
    }

    // onBeforeHandle
    const beforeGuard = await runGuards(hooks.onBeforeHandle, c)
    if (beforeGuard) return await fireOnResponse(hooks, c, beforeGuard)

    // Handler
    let response = await handler(c)

    // onAfterHandle
    for (const hook of hooks.onAfterHandle) {
      const replaced = await hook(c, response)
      if (replaced instanceof Response) {
        response = replaced
      }
    }

    return await fireOnResponse(hooks, c, response)
  } catch (error: unknown) {
    // onError hooks get first crack — they can inspect instanceof HTTPException
    for (const hook of hooks.onError) {
      try {
        const errResponse = await hook(c, error)
        return await fireOnResponse(hooks, c, errResponse)
      } catch {
        // Hook itself threw — try the next one
      }
    }

    // No hook handled it. HTTPException self-resolves; everything else → 500.
    if (error instanceof HTTPException) {
      return await fireOnResponse(hooks, c, error.toResponse())
    }
    return new Response("Internal Server Error", { status: 500 })
  }
}

async function fireOnResponse(hooks: HookSet, c: Context, response: Response): Promise<Response> {
  for (const hook of hooks.onResponse) {
    try {
      await hook(c, response)
    } catch {
      // onResponse hooks must not break the response
    }
  }
  return response
}

export {
  execute,
  createHookSet,
  mergeHooks,
  type HookSet,
  type GuardHook,
  type ParseHook,
  type TransformHook,
  type AfterHandleHook,
  type ErrorHook,
  type ResponseHook,
  type Handler,
}
