import { describe, expect, test } from "bun:test"
import { z } from "zod"
import { HttpError, Ma, mc } from "../src/index"

describe("in-process test client — mc(app)", () => {
  const app = new Ma()
    .derive((c) => ({ token: c.header("authorization") }))
    .get("/me", (c) => {
      if (c.get("token") !== "Bearer ok") throw new HttpError(401)
      return { name: "Alice" }
    })
    .post("/notes", { body: z.object({ text: z.string() }) }, (c) => ({ saved: c.body.text }))

  test("calls handle() directly — no server, no network", async () => {
    const client = mc(app, { headers: { authorization: "Bearer ok" } })
    const res = await client.me.get()
    expect(res.ok).toBe(true)
    expect(res.data).toEqual({ name: "Alice" })
  })

  test("failure statuses surface with ok: false", async () => {
    const client = mc(app)
    const res = await client.me.get()
    expect(res.ok).toBe(false)
    expect(res.status).toBe(401)
  })

  test("bodies and validation behave exactly like the network path", async () => {
    const client = mc(app)
    expect((await client.notes.post({ body: { text: "hi" } })).data).toEqual({ saved: "hi" })
    const invalid = await client.notes.post({ body: { text: 5 } as never })
    expect(invalid.status).toBe(400)
  })
})
