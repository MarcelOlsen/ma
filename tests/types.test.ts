/**
 * Type-level assertions — the compile-time contract of the framework.
 * If this file typechecks, inference is correct. The lone runtime test
 * exists so the file counts as a suite.
 */
import { test, expect } from "bun:test"
import { z } from "zod"
import { Ma, mc, HttpError } from "../src/index"
import type {
  ClientResponse,
  ExtractParams,
  InferContext,
  InferErrors,
  InferInput,
  InferOutput,
  MergeCtx,
  RouteMap,
} from "../src/index"
import type { Equal, Expect } from "./assert"

// --- path params ------------------------------------------------------------

type _P1 = Expect<Equal<ExtractParams<"/users/:id">, { id: string }>>
type _P2 = Expect<Equal<ExtractParams<"/users/:id/posts/:postId">, { id: string; postId: string }>>
type _P3 = Expect<Equal<ExtractParams<"/files/*">, { "*": string }>>
type _P4 = Expect<Equal<ExtractParams<"/health">, Record<string, never>>>

// --- context merging --------------------------------------------------------

type _M1 = Expect<Equal<MergeCtx<{ a: number }, { b: string }>, { a: number; b: string }>>
type _M2 = Expect<Equal<MergeCtx<{ a: number }, { a: string }>, { a: string }>>

// --- output inference -------------------------------------------------------

const app = new Ma()
  .get("/plain", () => ({ n: 1 }))
  .get("/branded", (c) => c.json({ tagged: true }))
  .get("/text", (c) => c.text("hi"))
  .get("/pinned", { response: z.object({ id: z.number() }) }, () => ({ id: 1 }))
  .get("/users/:id", (c) => ({ id: c.params.id }))
  .post(
    "/users",
    { body: z.object({ name: z.string(), size: z.string().transform((s) => s.length) }) },
    (c) => ({ name: c.body.name, size: c.body.size }),
  )
  .get(
    "/find/:id",
    {
      params: z.object({ id: z.coerce.number() }),
      errors: {
        404: z.object({ message: z.string() }),
        403: z.object({ message: z.string(), required: z.string() }),
      },
    },
    (c) => {
      type _ParamsCoerced = Expect<Equal<typeof c.params, { id: number }>>
      if (c.params.id === 0) return c.error(404, { message: "not found" })
      if (c.params.id === 1) return c.error(403, { message: "forbidden", required: "admin" })
      return c.json({ id: c.params.id })
    },
  )

type Routes = (typeof app)["_routes"]

type _O1 = Expect<Equal<Routes["GET /plain"]["output"], { n: number }>>
type _O2 = Expect<Equal<Routes["GET /branded"]["output"], { tagged: boolean }>>
type _O3 = Expect<Equal<Routes["GET /text"]["output"], string>>
type _O4 = Expect<Equal<Routes["GET /pinned"]["output"], { id: number }>>
// c.error returns are excluded from the success output
type _O5 = Expect<Equal<Routes["GET /find/:id"]["output"], { id: number }>>
// client-side body type is the schema *input* (pre-transform)
type _O6 = Expect<Equal<Routes["POST /users"]["body"], { name: string; size: string }>>
// server-side body type is the schema *output* (post-transform) — asserted via handler output
type _O7 = Expect<Equal<Routes["POST /users"]["output"], { name: string; size: number }>>

// --- client tree ------------------------------------------------------------

const client = mc(app)

type _C1 = Expect<Equal<InferOutput<typeof client.plain.get>, { n: number }>>
type _C2 = Expect<Equal<InferOutput<(typeof client.users)[":id"]["get"]>, { id: string }>>
type _C3 = Expect<
  Equal<InferInput<typeof client.users.post>["body"], { name: string; size: string }>
>
type _C4 = Expect<
  Equal<
    InferErrors<(typeof client.find)[":id"]["get"]>,
    | { ok: false; status: 404; data: { message: string }; headers: Headers }
    | { ok: false; status: 403; data: { message: string; required: string }; headers: Headers }
  >
>

// routes without declared errors return the honest union — data is unknown on failure
type PlainRes = Awaited<ReturnType<typeof client.plain.get>>
type _C5 = Expect<Equal<PlainRes, ClientResponse<{ n: number }>>>

export async function narrows() {
  const res = await client.find[":id"].get({ id: "5" })
  if (res.ok) {
    type _S = Expect<Equal<typeof res.data, { id: number }>>
  } else if (res.status === 404) {
    type _E404 = Expect<Equal<typeof res.data, { message: string }>>
  } else {
    type _E403 = Expect<Equal<typeof res.data, { message: string; required: string }>>
  }

  const plain = await client.plain.get()
  if (plain.ok) {
    type _S = Expect<Equal<typeof plain.data, { n: number }>>
  } else {
    type _F = Expect<Equal<typeof plain.data, unknown>>
  }
}

// --- context accumulation ---------------------------------------------------

type User = { id: number; name: string }

const ctxApp = new Ma()
  .decorate("version", "1.0.0")
  .derive(() => ({ user: null as User | null }))
  .guard<{ user: User }>((c) => {
    if (!c.get("user")) throw new HttpError(401)
  })
  .get("/me", (c) => {
    // narrowed by the guard: User, not User | null
    type _Narrowed = Expect<Equal<ReturnType<typeof c.get<"user">>, User>>
    return c.json({ name: c.get("user").name, version: c.get("version") })
  })

type _X1 = Expect<Equal<InferContext<typeof ctxApp>, { version: string; user: User }>>

// --- groups -----------------------------------------------------------------

const grouped = new Ma().group("/api", (g) => g.get("/health", () => "ok"))
type _G1 = Expect<Equal<(typeof grouped)["_routes"]["GET /api/health"]["output"], string>>

// --- plugins ----------------------------------------------------------------

function versionPlugin<TCtx extends Record<string, unknown>, TRoutes extends RouteMap>(
  plugged: Ma<TCtx, TRoutes>,
) {
  return plugged.decorate("pluginVersion", 2)
}

const withPlugin = new Ma().use(versionPlugin).get("/v", (c) => c.get("pluginVersion"))
type _U1 = Expect<Equal<(typeof withPlugin)["_routes"]["GET /v"]["output"], number>>

test("type suite compiles", () => {
  expect(true).toBe(true)
})
