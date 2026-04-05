import { describe, expect, test } from "bun:test"
import { Router } from "../src/core/router"

describe("Router", () => {
  // -------------------------------------------------------------------------
  // Static routes
  // -------------------------------------------------------------------------

  test("matches exact static path", () => {
    const r = new Router()
    r.add("GET", "/", "root")
    r.add("GET", "/users", "users")
    r.add("GET", "/users/list", "users-list")

    expect(r.find("GET", "/")).toEqual({ handler: "root", params: {} })
    expect(r.find("GET", "/users")).toEqual({ handler: "users", params: {} })
    expect(r.find("GET", "/users/list")).toEqual({ handler: "users-list", params: {} })
  })

  test("returns null for unregistered path", () => {
    const r = new Router()
    r.add("GET", "/users", "users")

    expect(r.find("GET", "/posts")).toBeNull()
    expect(r.find("GET", "/users/123")).toBeNull()
  })

  test("differentiates HTTP methods", () => {
    const r = new Router()
    r.add("GET", "/users", "get-users")
    r.add("POST", "/users", "create-user")

    expect(r.find("GET", "/users")).toEqual({ handler: "get-users", params: {} })
    expect(r.find("POST", "/users")).toEqual({ handler: "create-user", params: {} })
    expect(r.find("DELETE", "/users")).toBeNull()
  })

  test("handles shared prefixes correctly", () => {
    const r = new Router()
    r.add("GET", "/users", "users")
    r.add("GET", "/users/active", "active")
    r.add("GET", "/users/archived", "archived")

    expect(r.find("GET", "/users")).toEqual({ handler: "users", params: {} })
    expect(r.find("GET", "/users/active")).toEqual({ handler: "active", params: {} })
    expect(r.find("GET", "/users/archived")).toEqual({ handler: "archived", params: {} })
  })

  // -------------------------------------------------------------------------
  // Dynamic segments
  // -------------------------------------------------------------------------

  test("matches single param", () => {
    const r = new Router()
    r.add("GET", "/users/:id", "user")

    expect(r.find("GET", "/users/123")).toEqual({ handler: "user", params: { id: "123" } })
    expect(r.find("GET", "/users/abc")).toEqual({ handler: "user", params: { id: "abc" } })
  })

  test("matches multiple params", () => {
    const r = new Router()
    r.add("GET", "/users/:userId/posts/:postId", "user-post")

    expect(r.find("GET", "/users/1/posts/42")).toEqual({
      handler: "user-post",
      params: { userId: "1", postId: "42" },
    })
  })

  test("param does not match empty segment", () => {
    const r = new Router()
    r.add("GET", "/users/:id", "user")

    // Trailing slash gives empty segment after /users/
    expect(r.find("GET", "/users/")).toBeNull()
  })

  test("static takes priority over param", () => {
    const r = new Router()
    r.add("GET", "/users/me", "me")
    r.add("GET", "/users/:id", "user")

    expect(r.find("GET", "/users/me")).toEqual({ handler: "me", params: {} })
    expect(r.find("GET", "/users/123")).toEqual({ handler: "user", params: { id: "123" } })
  })

  // -------------------------------------------------------------------------
  // Wildcards
  // -------------------------------------------------------------------------

  test("matches wildcard", () => {
    const r = new Router()
    r.add("GET", "/files/*path", "files")

    expect(r.find("GET", "/files/a/b/c.txt")).toEqual({
      handler: "files",
      params: { path: "a/b/c.txt" },
    })
  })

  test("wildcard matches empty remainder", () => {
    const r = new Router()
    r.add("GET", "/files/*path", "files")

    expect(r.find("GET", "/files/")).toEqual({ handler: "files", params: { path: "" } })
  })

  test("static beats wildcard", () => {
    const r = new Router()
    r.add("GET", "/files/readme", "readme")
    r.add("GET", "/files/*path", "files")

    expect(r.find("GET", "/files/readme")).toEqual({ handler: "readme", params: {} })
    expect(r.find("GET", "/files/other")).toEqual({ handler: "files", params: { path: "other" } })
  })

  // -------------------------------------------------------------------------
  // Edge cases
  // -------------------------------------------------------------------------

  test("handles all HTTP methods", () => {
    const r = new Router()
    const methods = ["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"] as const
    for (const m of methods) {
      r.add(m, "/test", m)
    }
    for (const m of methods) {
      expect(r.find(m, "/test")).toEqual({ handler: m, params: {} })
    }
  })

  test("many routes with shared prefixes", () => {
    const r = new Router()
    r.add("GET", "/api/v1/users", "v1-users")
    r.add("GET", "/api/v1/posts", "v1-posts")
    r.add("GET", "/api/v2/users", "v2-users")
    r.add("GET", "/api/v2/posts", "v2-posts")

    expect(r.find("GET", "/api/v1/users")).toEqual({ handler: "v1-users", params: {} })
    expect(r.find("GET", "/api/v2/posts")).toEqual({ handler: "v2-posts", params: {} })
    expect(r.find("GET", "/api/v3/users")).toBeNull()
  })
})
