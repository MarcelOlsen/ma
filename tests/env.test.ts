import { describe, test, expect, afterEach } from "bun:test"
import { Type } from "@sinclair/typebox"
import { Ma } from "../src/core/app"

// Use unique key names to avoid collisions with real env vars
const KEY = "MA_TEST_DB_URL"
const KEY2 = "MA_TEST_OPTIONAL"

afterEach(() => {
  delete process.env[KEY]
  delete process.env[KEY2]
})

describe("app.env()", () => {
  test("valid env — c.get('env') typed and accessible in handler", async () => {
    process.env[KEY] = "postgres://localhost/db"

    const app = new Ma()
      .env(Type.Object({ [KEY]: Type.String() }))
      .get("/env", (c) => ({ url: c.get("env")[KEY] }))

    const res = await app.handle(new Request("http://localhost/env"))
    expect(await res.json()).toEqual({ url: "postgres://localhost/db" })
  })

  test("missing required env var — throws at startup", () => {
    delete process.env[KEY]

    expect(() =>
      new Ma().env(Type.Object({ [KEY]: Type.String() }))
    ).toThrow("Environment validation failed")
  })

  test("error message includes the failing key path", () => {
    delete process.env[KEY]

    let message = ""
    try { new Ma().env(Type.Object({ [KEY]: Type.String() })) } catch (e) { message = (e as Error).message }

    expect(message).toContain(KEY)
  })

  test("optional env var — does not throw when absent", () => {
    delete process.env[KEY2]

    expect(() =>
      new Ma().env(Type.Object({ [KEY2]: Type.Optional(Type.String()) }))
    ).not.toThrow()
  })

  test("optional env var — accessible when present", async () => {
    process.env[KEY2] = "hello"

    const app = new Ma()
      .env(Type.Object({ [KEY2]: Type.Optional(Type.String()) }))
      .get("/env", (c) => ({ val: c.get("env")[KEY2] }))

    const res = await app.handle(new Request("http://localhost/env"))
    expect(await res.json()).toEqual({ val: "hello" })
  })

  test("multiple env vars — all validated together", () => {
    process.env[KEY] = "postgres://localhost/db"
    delete process.env[KEY2]

    // Both required, one missing → throws
    expect(() =>
      new Ma().env(Type.Object({ [KEY]: Type.String(), [KEY2]: Type.String() }))
    ).toThrow("Environment validation failed")
  })

  test("env is available via derive chain", async () => {
    process.env[KEY] = "secret"

    const app = new Ma()
      .env(Type.Object({ [KEY]: Type.String() }))
      .derive((c) => ({ token: c.get("env")[KEY].toUpperCase() }))
      .get("/token", (c) => ({ token: c.get("token") }))

    const res = await app.handle(new Request("http://localhost/token"))
    expect(await res.json()).toEqual({ token: "SECRET" })
  })
})
