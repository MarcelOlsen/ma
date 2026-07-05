import { describe, expect, test } from "bun:test"
import { HttpError, Ma } from "../src/index"

const req = (path: string, headers: Record<string, string> = {}) =>
  new Request(`http://test.local${path}`, { headers })

type User = { name: string; role: string }

const auth = (c: { header(name: string): string | null }): User | null => {
  const token = c.header("authorization")
  return token === "Bearer valid" ? { name: "Alice", role: "admin" } : null
}

describe("guards", () => {
  test("apply only to routes registered after the guard", async () => {
    const app = new Ma()
      .get("/public", () => "open")
      .derive((c) => ({ user: auth(c) }))
      .guard<{ user: User }>((c) => {
        if (!c.get("user")) throw new HttpError(401)
      })
      .get("/private", (c) => c.get("user").name)

    expect((await app.handle(req("/public"))).status).toBe(200)
    expect((await app.handle(req("/private"))).status).toBe(401)
    const authed = await app.handle(req("/private", { authorization: "Bearer valid" }))
    expect(await authed.text()).toBe("Alice")
  })

  test("guard returning a Response short-circuits", async () => {
    const app = new Ma()
      .guard((c) => {
        if (!c.header("x-key")) return new Response("key required", { status: 428 })
      })
      .get("/", () => "in")
    const res = await app.handle(req("/"))
    expect(res.status).toBe(428)
    expect(await res.text()).toBe("key required")
  })

  test("async guards are awaited", async () => {
    const app = new Ma()
      .guard(async () => new Response("always blocked", { status: 403 }))
      .get("/", () => "in")
    expect((await app.handle(req("/"))).status).toBe(403)
  })

  test("guards stack in order", async () => {
    const order: string[] = []
    const app = new Ma()
      .guard(() => {
        order.push("first")
      })
      .guard(() => {
        order.push("second")
      })
      .get("/", () => "ok")
    await app.handle(req("/"))
    expect(order).toEqual(["first", "second"])
  })

  test("groups inherit guards registered before them", async () => {
    const app = new Ma()
      .guard((c) => {
        if (!c.header("x-key")) return new Response(null, { status: 401 })
      })
      .group("/admin", (g) => g.get("/stats", () => ({ visits: 1 })))

    expect((await app.handle(req("/admin/stats"))).status).toBe(401)
    const ok = await app.handle(req("/admin/stats", { "x-key": "yes" }))
    expect(await ok.json()).toEqual({ visits: 1 })
  })

  test("guards added inside a group stay inside the group", async () => {
    const app = new Ma()
      .group("/locked", (g) =>
        g.guard(() => new Response(null, { status: 423 })).get("/x", () => "never"),
      )
      .get("/free", () => "free")

    expect((await app.handle(req("/locked/x"))).status).toBe(423)
    expect((await app.handle(req("/free"))).status).toBe(200)
  })
})
