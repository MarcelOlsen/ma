import { describe, expect, test } from "bun:test"
import { Router } from "../src/router"

const make = (...paths: string[]) => {
  const router = new Router<string>()
  for (const path of paths) router.add("GET", path, path)
  return router
}

describe("Router", () => {
  test("static match", () => {
    const r = make("/users", "/users/all")
    expect(r.find("GET", "/users")?.store).toBe("/users")
    expect(r.find("GET", "/users/all")?.store).toBe("/users/all")
    expect(r.find("GET", "/user")).toBeNull()
  })

  test("methods are isolated", () => {
    const r = new Router<string>()
    r.add("GET", "/x", "get")
    r.add("POST", "/x", "post")
    expect(r.find("GET", "/x")?.store).toBe("get")
    expect(r.find("POST", "/x")?.store).toBe("post")
    expect(r.find("PUT", "/x")).toBeNull()
  })

  test("params capture segments", () => {
    const r = make("/users/:id/posts/:postId")
    const m = r.find("GET", "/users/7/posts/42")
    expect(m?.store).toBe("/users/:id/posts/:postId")
    expect(m?.params).toEqual({ id: "7", postId: "42" })
  })

  test("static beats param beats wildcard", () => {
    const r = make("/users/all", "/users/:id", "/users/*")
    expect(r.find("GET", "/users/all")?.store).toBe("/users/all")
    expect(r.find("GET", "/users/7")?.store).toBe("/users/:id")
    expect(r.find("GET", "/users/7/posts")?.store).toBe("/users/*")
  })

  test("backtracks when a static prefix dead-ends", () => {
    const r = make("/users/all/count", "/users/:id/posts")
    // "all" matches the static branch but that branch has no /posts — must fall back to :id
    const m = r.find("GET", "/users/all/posts")
    expect(m?.store).toBe("/users/:id/posts")
    expect(m?.params).toEqual({ id: "all" })
  })

  test("different param names at one position both resolve", () => {
    const r = make("/a/:x/left", "/a/:y/right")
    expect(r.find("GET", "/a/1/left")?.params).toEqual({ x: "1" })
    expect(r.find("GET", "/a/2/right")?.params).toEqual({ y: "2" })
  })

  test("params never match empty segments", () => {
    const r = make("/users/:id")
    expect(r.find("GET", "/users/")).toBeNull()
    expect(r.find("GET", "/users//")).toBeNull()
  })

  test("wildcard captures the joined rest", () => {
    const r = make("/files/*")
    expect(r.find("GET", "/files/a/b/c")?.params).toEqual({ "*": "a/b/c" })
    expect(r.find("GET", "/files")).toBeNull()
  })

  test("wildcard must be terminal", () => {
    const r = new Router<string>()
    expect(() => r.add("GET", "/a/*/b", "bad")).toThrow()
  })

  test("root route", () => {
    const r = make("/")
    expect(r.find("GET", "/")?.store).toBe("/")
  })
})
