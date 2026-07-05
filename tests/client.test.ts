import { afterAll, describe, expect, test } from "bun:test"
import { z } from "zod"
import { Ma, mc } from "../src/index"

const app = new Ma()
  .get("/", () => ({ root: true }))
  .get("/echo-headers", (c) => ({
    auth: c.header("authorization"),
    extra: c.header("x-extra"),
  }))
  .get("/users", { query: z.object({ page: z.coerce.number().optional() }) }, (c) => ({
    page: c.query.page ?? 0,
  }))
  .post("/users", { body: z.object({ name: z.string() }) }, (c) => ({ created: c.body.name }))
  .get("/users/:id", (c) => ({ id: c.params.id }))
  .delete("/users/:id", (c) => ({ deleted: c.params.id }))

const server = Bun.serve({ port: 0, fetch: app.fetch })
afterAll(() => server.stop())

describe("network client", () => {
  const client = mc<typeof app>(server.url.href)

  test("dispatches by method and path", async () => {
    expect((await client.users[":id"].get({ id: "9" })).data).toEqual({ id: "9" })
    expect((await client.users[":id"].delete({ id: "9" })).data).toEqual({ deleted: "9" })
  })

  test("root path works", async () => {
    expect((await client.get()).data).toEqual({ root: true })
  })

  test("path params are URL-encoded", async () => {
    const res = await client.users[":id"].get({ id: "hello world/x" })
    expect(res.data).toEqual({ id: "hello world/x" })
  })

  test("query values serialize and undefined is skipped", async () => {
    expect((await client.users.get({ query: { page: 3 } })).data).toEqual({ page: 3 })
    expect((await client.users.get({ query: { page: undefined } })).data).toEqual({ page: 0 })
    expect((await client.users.get()).data).toEqual({ page: 0 })
  })

  test("json body round-trips", async () => {
    const res = await client.users.post({ body: { name: "Ada" } })
    expect(res.ok).toBe(true)
    expect(res.data).toEqual({ created: "Ada" })
  })

  test("default and per-request headers merge, per-request wins", async () => {
    const authed = mc<typeof app>(server.url.href, {
      headers: { authorization: "Bearer default", "x-extra": "base" },
    })
    const res = await authed["echo-headers"].get({ headers: { "x-extra": "override" } })
    expect(res.data).toEqual({ auth: "Bearer default", extra: "override" })
  })

  test("trailing slashes in the base URL are normalized", async () => {
    const slashed = mc<typeof app>(`${server.url.href}///`)
    expect((await slashed.users[":id"].get({ id: "1" })).data).toEqual({ id: "1" })
  })
})

describe("proxy safety", () => {
  const client = mc(app)

  test("symbol access returns undefined instead of exploding", () => {
    const c = client as unknown as Record<symbol, unknown>
    expect(c[Symbol.iterator]).toBeUndefined()
    expect(c[Symbol.toPrimitive]).toBeUndefined()
  })

  test("awaiting an intermediate proxy does not hang", async () => {
    // `await` probes .then — the proxy must not pretend to be thenable
    const users = await (client.users as unknown as Promise<unknown>)
    expect(users).toBeDefined()
  })
})
