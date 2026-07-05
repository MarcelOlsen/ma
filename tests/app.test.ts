import { describe, expect, test } from "bun:test"
import { Ma } from "../src/index"

const req = (path: string, init?: RequestInit) => new Request(`http://test.local${path}`, init)

describe("routing", () => {
  test("all seven methods dispatch", async () => {
    const app = new Ma()
      .get("/x", () => "get")
      .post("/x", () => "post")
      .put("/x", () => "put")
      .delete("/x", () => "delete")
      .patch("/x", () => "patch")
      .head("/x", () => "head")
      .options("/x", () => "options")
    for (const method of ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
      const res = await app.handle(req("/x", { method }))
      expect(await res.text()).toBe(method.toLowerCase())
    }
    const head = await app.handle(req("/x", { method: "HEAD" }))
    expect(head.status).toBe(200)
  })

  test("path params reach the handler decoded", async () => {
    const app = new Ma().get("/users/:id", (c) => ({ id: c.params.id }))
    const res = await app.handle(req("/users/hello%20world"))
    expect(await res.json()).toEqual({ id: "hello world" })
  })

  test("wildcard captures the rest of the path", async () => {
    const app = new Ma().get("/files/*", (c) => ({ rest: c.params["*"] }))
    const res = await app.handle(req("/files/a/b/c.txt"))
    expect(await res.json()).toEqual({ rest: "a/b/c.txt" })
  })

  test("unmatched path is a plain 404", async () => {
    const app = new Ma().get("/x", () => "x")
    const res = await app.handle(req("/nope"))
    expect(res.status).toBe(404)
    expect(await res.text()).toBe("Not Found")
  })

  test("custom notFound sees context and coerces its return", async () => {
    const app = new Ma()
      .decorate("name", "ma")
      .notFound((c) => ({ missing: c.path, app: c.get("name") }))
    const res = await app.handle(req("/ghost"))
    expect(await res.json()).toEqual({ missing: "/ghost", app: "ma" })
  })
})

describe("response coercion", () => {
  test("string → text/plain", async () => {
    const res = await new Ma().get("/", () => "hi").handle(req("/"))
    expect(res.headers.get("content-type")).toContain("text/plain")
    expect(await res.text()).toBe("hi")
  })

  test("object → application/json", async () => {
    const res = await new Ma().get("/", () => ({ a: 1 })).handle(req("/"))
    expect(res.headers.get("content-type")).toContain("application/json")
    expect(await res.json()).toEqual({ a: 1 })
  })

  test("number → JSON, not a status code", async () => {
    const res = await new Ma().get("/", () => 42).handle(req("/"))
    expect(res.status).toBe(200)
    expect(await res.json()).toBe(42)
  })

  test("null and undefined → 204", async () => {
    const app = new Ma().get("/null", () => null).get("/undef", () => undefined)
    expect((await app.handle(req("/null"))).status).toBe(204)
    expect((await app.handle(req("/undef"))).status).toBe(204)
  })

  test("Response passes through untouched", async () => {
    const app = new Ma().get("/", () => new Response("raw", { status: 418 }))
    const res = await app.handle(req("/"))
    expect(res.status).toBe(418)
    expect(await res.text()).toBe("raw")
  })

  test("c.json carries custom status and headers", async () => {
    const app = new Ma().get("/", (c) =>
      c.json({ made: true }, { status: 201, headers: { "x-total": "9" } }),
    )
    const res = await app.handle(req("/"))
    expect(res.status).toBe(201)
    expect(res.headers.get("x-total")).toBe("9")
  })

  test("c.redirect sets location", async () => {
    const app = new Ma().get("/", (c) => c.redirect("/there", 301))
    const res = await app.handle(req("/"))
    expect(res.status).toBe(301)
    expect(res.headers.get("location")).toBe("/there")
  })
})

describe("context state", () => {
  test("decorate is visible in handlers", async () => {
    const app = new Ma().decorate("version", "2.0").get("/", (c) => c.get("version"))
    expect(await (await app.handle(req("/"))).text()).toBe("2.0")
  })

  test("derives layer and can be async", async () => {
    const app = new Ma()
      .derive(() => ({ base: 2 }))
      .derive(async (c) => ({ doubled: c.get("base") * 2 }))
      .get("/", (c) => ({ n: c.get("doubled") }))
    expect(await (await app.handle(req("/"))).json()).toEqual({ n: 4 })
  })

  test("derives run per request, not at startup", async () => {
    let runs = 0
    const app = new Ma().derive(() => ({ n: ++runs })).get("/", (c) => ({ n: c.get("n") }))
    expect(runs).toBe(0)
    await app.handle(req("/"))
    await app.handle(req("/"))
    expect(runs).toBe(2)
  })
})

describe("groups", () => {
  test("prefixes routes, supports nesting", async () => {
    const app = new Ma().group("/api", (g) =>
      g.get("/health", () => "ok").group("/v1", (v) => v.get("/users", () => ["a"])),
    )
    expect(await (await app.handle(req("/api/health"))).text()).toBe("ok")
    expect(await (await app.handle(req("/api/v1/users"))).json()).toEqual(["a"])
    expect((await app.handle(req("/health"))).status).toBe(404)
  })
})

describe("plugins", () => {
  test("use() applies an app transformer", async () => {
    const app = new Ma()
      .use((a) => a.decorate("plugged", true))
      .get("/", (c) => ({ plugged: c.get("plugged") }))
    expect(await (await app.handle(req("/"))).json()).toEqual({ plugged: true })
  })
})

describe("hooks", () => {
  test("onRequest can short-circuit", async () => {
    let handlerRan = false
    const app = new Ma()
      .onRequest((c) => {
        if (c.header("x-block")) return new Response("blocked", { status: 403 })
      })
      .get("/", () => {
        handlerRan = true
        return "through"
      })
    const blocked = await app.handle(req("/", { headers: { "x-block": "1" } }))
    expect(blocked.status).toBe(403)
    expect(handlerRan).toBe(false)
    expect(await (await app.handle(req("/"))).text()).toBe("through")
  })

  test("onResponse observes every response", async () => {
    const seen: number[] = []
    const app = new Ma()
      .onResponse((_c, res) => {
        seen.push(res.status)
      })
      .get("/", () => "ok")
    await app.handle(req("/"))
    expect(seen).toEqual([200])
  })
})
