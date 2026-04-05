/**
 * Type-level assertions for the Ma type layer.
 * These are compile-time tests — if this file compiles, the types are correct.
 */

import { Type } from "@sinclair/typebox"
import type { Static } from "@sinclair/typebox"
import type {
  TypedResponse,
  ExtractOutput,
  RouteMap,
  MergeRoute,
  ExtractParams,
  RouteKey,
  ResolveOutput,
  InputSchema,
  ContextState,
  MergeCtx,
  ResolvedParams,
  ResolvedBody,
  ResolvedQuery,
  Client,
  Equal,
  Expect,
} from "../src/types/index"

// ---------------------------------------------------------------------------
// TypedResponse & ExtractOutput
// ---------------------------------------------------------------------------

declare function makeTypedResponse<T>(data: T): TypedResponse<T>

// Sync handler
const syncHandler = () => makeTypedResponse({ id: 1, name: "Alice" })
type _T1 = Expect<Equal<ExtractOutput<typeof syncHandler>, { id: number; name: string }>>

// Async handler
const asyncHandler = async () => makeTypedResponse({ ok: true })
type _T2 = Expect<Equal<ExtractOutput<typeof asyncHandler>, { ok: boolean }>>

// .then() chain (Promise depth)
const thenHandler = () => Promise.resolve(makeTypedResponse("hello")).then((r) => r)
type _T3 = Expect<Equal<ExtractOutput<typeof thenHandler>, string>>

// Non-branded Response → unknown (body type can't be inferred)
const plainHandler = () => new Response("plain")
type _T4 = Expect<Equal<ExtractOutput<typeof plainHandler>, unknown>>

// Plain value → the value type itself (Elysia-style return)
const plainValueHandler = () => ({ id: 1, name: "Alice" })
type _T5 = Expect<Equal<ExtractOutput<typeof plainValueHandler>, { id: number; name: string }>>

const plainStringHandler = () => "hello"
type _T6 = Expect<Equal<ExtractOutput<typeof plainStringHandler>, string>>

// ---------------------------------------------------------------------------
// ExtractParams
// ---------------------------------------------------------------------------

type _P1 = Expect<Equal<ExtractParams<"/users">, Record<string, never>>>
type _P2 = Expect<Equal<ExtractParams<"/users/:id">, { id: string }>>
type _P3 = Expect<Equal<ExtractParams<"/users/:id/posts/:postId">, { id: string; postId: string }>>
type _P4 = Expect<Equal<ExtractParams<"/:a/:b/:c">, { a: string; b: string; c: string }>>

// ---------------------------------------------------------------------------
// RouteKey
// ---------------------------------------------------------------------------

type _K1 = Expect<Equal<RouteKey<"get", "/users">, "GET /users">>
type _K2 = Expect<Equal<RouteKey<"POST", "/items">, "POST /items">>

// ---------------------------------------------------------------------------
// MergeRoute — flat merge, no intersections
// ---------------------------------------------------------------------------

type EmptyRoutes = {}
type Routes1 = MergeRoute<EmptyRoutes, "GET /users", { id: number }>
type _M1 = Expect<Equal<Routes1["GET /users"]["output"], { id: number }>>

type Routes2 = MergeRoute<Routes1, "POST /users", { created: boolean }>
type _M2 = Expect<Equal<Routes2["GET /users"]["output"], { id: number }>>
type _M3 = Expect<Equal<Routes2["POST /users"]["output"], { created: boolean }>>

// Overwrite existing key
type Routes3 = MergeRoute<Routes2, "GET /users", { id: string; name: string }>
type _M4 = Expect<Equal<Routes3["GET /users"]["output"], { id: string; name: string }>>
type _M5 = Expect<Equal<Routes3["POST /users"]["output"], { created: boolean }>>

// ---------------------------------------------------------------------------
// MergeCtx — flat context merge
// ---------------------------------------------------------------------------

type Ctx0 = {}
type Ctx1 = MergeCtx<Ctx0, { db: "Database" }>
type _C1 = Expect<Equal<Ctx1, { db: "Database" }>>

type Ctx2 = MergeCtx<Ctx1, { auth: "AuthService" }>
type _C2 = Expect<Equal<Ctx2, { db: "Database"; auth: "AuthService" }>>

// Override existing key
type Ctx3 = MergeCtx<Ctx2, { db: "BetterDatabase" }>
type _C3 = Expect<Equal<Ctx3, { db: "BetterDatabase"; auth: "AuthService" }>>

// ---------------------------------------------------------------------------
// ResolvedParams / ResolvedBody / ResolvedQuery
// ---------------------------------------------------------------------------

const ParamsSchema = Type.Object({ id: Type.String() })
const BodySchema = Type.Object({ name: Type.String(), age: Type.Number() })
const QuerySchema = Type.Object({ page: Type.String() })

type SchemaInput = {
  params: typeof ParamsSchema
  body: typeof BodySchema
  query: typeof QuerySchema
}

type _R1 = Expect<Equal<ResolvedParams<SchemaInput>, { id: string }>>
type _R2 = Expect<Equal<ResolvedBody<SchemaInput>, { name: string; age: number }>>
type _R3 = Expect<Equal<ResolvedQuery<SchemaInput>, { page: string }>>

// Fallback when no schema
type _R4 = Expect<Equal<ResolvedParams<{}>, Record<string, string>>>
type _R5 = Expect<Equal<ResolvedBody<{}>, unknown>>
type _R6 = Expect<Equal<ResolvedQuery<{}>, Record<string, string>>>

// ---------------------------------------------------------------------------
// ResolveOutput — response schema vs handler inference
// ---------------------------------------------------------------------------

const ResponseSchema = Type.Object({ id: Type.Number(), name: Type.String() })

// With response schema → Static<TResponseSchema>
type _RO1 = Expect<
  Equal<
    ResolveOutput<typeof syncHandler, typeof ResponseSchema>,
    { id: number; name: string }
  >
>

// Without response schema → ExtractOutput<H>
type _RO2 = Expect<
  Equal<
    ResolveOutput<typeof syncHandler, undefined>,
    { id: number; name: string }
  >
>

// ---------------------------------------------------------------------------
// RouteKey composition
// ---------------------------------------------------------------------------

type _RK = Expect<Equal<RouteKey<"get", "/users/:id">, "GET /users/:id">>

// ---------------------------------------------------------------------------
// Client type construction
// ---------------------------------------------------------------------------

type TestRoutes = {
  "GET /users": { output: { id: number; name: string }; input: {} }
  "POST /users": {
    output: { created: boolean }
    input: { body: typeof BodySchema }
  }
  "GET /users/:id": {
    output: { id: number; name: string }
    input: { params: typeof ParamsSchema }
  }
}

type TestClient = Client<TestRoutes>

// Tree navigation — static segments as properties
type _CL1 = Expect<Equal<
  Awaited<ReturnType<TestClient["users"]["get"]>>["json"] extends () => Promise<{ id: number; name: string }> ? true : false,
  true
>>

// POST with body args
type _CL2 = Expect<Equal<
  Parameters<TestClient["users"]["post"]>[0],
  { body: { name: string; age: number } }
>>

// GET with param segment — params are flat in method args
type _CL3 = Expect<Equal<
  Parameters<TestClient["users"][":id"]["get"]>[0],
  { id: string }
>>

// ---------------------------------------------------------------------------
// Compile check — if this file compiles, all assertions pass.
// ---------------------------------------------------------------------------
export {}
