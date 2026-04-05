import { describe, expect, test, mock } from "bun:test"
import { Context } from "../src/core/context"
import { execute, createHookSet } from "../src/core/lifecycle"
import type { HookSet } from "../src/core/lifecycle"

function makeCtx(state: Record<string, unknown> = {}) {
  return new Context({
    req: new Request("http://localhost/test"),
    params: {},
    body: null,
    query: {},
    state,
  })
}

function handler(c: Context) {
  return c.json({ ok: true })
}

describe("Lifecycle", () => {
  // ---------------------------------------------------------------------------
  // Happy path
  // ---------------------------------------------------------------------------

  test("runs handler with no hooks", async () => {
    const c = makeCtx()
    const hooks = createHookSet()
    const res = await execute(c, handler, hooks)

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
  })

  // ---------------------------------------------------------------------------
  // onRequest
  // ---------------------------------------------------------------------------

  test("onRequest can short-circuit", async () => {
    const c = makeCtx()
    const hooks = createHookSet()
    hooks.onRequest.push(() => new Response("blocked", { status: 403 }))

    const res = await execute(c, handler, hooks)
    expect(res.status).toBe(403)
    expect(await res.text()).toBe("blocked")
  })

  test("onRequest void continues to handler", async () => {
    const c = makeCtx()
    const hooks = createHookSet()
    const spy = mock(() => {})
    hooks.onRequest.push(spy)

    const res = await execute(c, handler, hooks)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(await res.json()).toEqual({ ok: true })
  })

  // ---------------------------------------------------------------------------
  // onBeforeHandle
  // ---------------------------------------------------------------------------

  test("onBeforeHandle can short-circuit", async () => {
    const c = makeCtx()
    const hooks = createHookSet()
    hooks.onBeforeHandle.push(() => new Response("early", { status: 401 }))

    const res = await execute(c, handler, hooks)
    expect(res.status).toBe(401)
  })

  // ---------------------------------------------------------------------------
  // onTransform
  // ---------------------------------------------------------------------------

  test("onTransform runs before handler", async () => {
    const c = makeCtx()
    const hooks = createHookSet()
    hooks.onTransform.push((ctx) => { ctx.set("transformed", true) })

    const h = (ctx: Context) => ctx.json({ transformed: ctx.get("transformed") })
    const res = await execute(c, h, hooks)
    expect(await res.json()).toEqual({ transformed: true })
  })

  // ---------------------------------------------------------------------------
  // onAfterHandle
  // ---------------------------------------------------------------------------

  test("onAfterHandle can replace response", async () => {
    const c = makeCtx()
    const hooks = createHookSet()
    hooks.onAfterHandle.push((_c, _res) =>
      new Response("replaced", { status: 201 })
    )

    const res = await execute(c, handler, hooks)
    expect(res.status).toBe(201)
    expect(await res.text()).toBe("replaced")
  })

  test("onAfterHandle void keeps original response", async () => {
    const c = makeCtx()
    const hooks = createHookSet()
    const spy = mock((_c: Context, _res: Response) => {})
    hooks.onAfterHandle.push(spy)

    const res = await execute(c, handler, hooks)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(await res.json()).toEqual({ ok: true })
  })

  // ---------------------------------------------------------------------------
  // onError
  // ---------------------------------------------------------------------------

  test("onError catches handler throws", async () => {
    const c = makeCtx()
    const hooks = createHookSet()
    hooks.onError.push((_c, err) =>
      new Response(String(err), { status: 500 })
    )

    const throwing = () => { throw new Error("boom") }
    const res = await execute(c, throwing, hooks)
    expect(res.status).toBe(500)
    expect(await res.text()).toBe("Error: boom")
  })

  test("unhandled error returns 500", async () => {
    const c = makeCtx()
    const hooks = createHookSet()

    const throwing = () => { throw new Error("unhandled") }
    const res = await execute(c, throwing, hooks)
    expect(res.status).toBe(500)
    expect(await res.text()).toBe("Internal Server Error")
  })

  // ---------------------------------------------------------------------------
  // onResponse
  // ---------------------------------------------------------------------------

  test("onResponse fires after response", async () => {
    const c = makeCtx()
    const hooks = createHookSet()
    const spy = mock((_c: Context, _res: Response) => {})
    hooks.onResponse.push(spy)

    await execute(c, handler, hooks)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  test("onResponse error does not break response", async () => {
    const c = makeCtx()
    const hooks = createHookSet()
    hooks.onResponse.push(() => { throw new Error("log failure") })

    const res = await execute(c, handler, hooks)
    expect(await res.json()).toEqual({ ok: true })
  })

  // ---------------------------------------------------------------------------
  // Hook ordering
  // ---------------------------------------------------------------------------

  test("hooks execute in correct order", async () => {
    const order: string[] = []
    const c = makeCtx()
    const hooks = createHookSet()

    hooks.onRequest.push(() => { order.push("onRequest") })
    hooks.onTransform.push(() => { order.push("onTransform") })
    hooks.onBeforeHandle.push(() => { order.push("onBeforeHandle") })
    hooks.onAfterHandle.push((_c, _r) => { order.push("onAfterHandle") })
    hooks.onResponse.push((_c, _r) => { order.push("onResponse") })

    const h = (ctx: Context) => {
      order.push("handler")
      return ctx.json({})
    }

    await execute(c, h, hooks)
    expect(order).toEqual([
      "onRequest",
      "onTransform",
      "onBeforeHandle",
      "handler",
      "onAfterHandle",
      "onResponse",
    ])
  })

  // ---------------------------------------------------------------------------
  // Short-circuit still fires onResponse
  // ---------------------------------------------------------------------------

  test("short-circuit from onRequest still fires onResponse", async () => {
    const c = makeCtx()
    const hooks = createHookSet()
    const spy = mock((_c: Context, _res: Response) => {})

    hooks.onRequest.push(() => new Response("early", { status: 403 }))
    hooks.onResponse.push(spy)

    await execute(c, handler, hooks)
    expect(spy).toHaveBeenCalledTimes(1)
  })
})
