/**
 * Radix tree router. Pure runtime — no generics.
 *
 * Supports:
 *   - Static segments:  /users/list
 *   - Dynamic segments: /users/:id
 *   - Wildcards:        /files/*
 */

const METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"] as const
type Method = (typeof METHODS)[number]

interface RouteMatch {
  handler: unknown
  params: Record<string, string>
}

const enum NodeKind {
  Static = 0,
  Param = 1,
  Wildcard = 2,
}

interface Node {
  segment: string
  kind: NodeKind
  handlers: Partial<Record<Method, unknown>>
  children: Node[]
  paramName: string | null
}

function createNode(segment: string, kind: NodeKind): Node {
  return {
    segment,
    kind,
    handlers: {},
    children: [],
    paramName: kind === NodeKind.Param ? segment.slice(1) : kind === NodeKind.Wildcard ? segment.slice(1) || "*" : null,
  }
}

/**
 * Find the length of the common prefix between two strings.
 */
function commonPrefixLength(a: string, b: string): number {
  const len = Math.min(a.length, b.length)
  let i = 0
  while (i < len && a.charCodeAt(i) === b.charCodeAt(i)) i++
  return i
}

/**
 * Split a path into segments for param/wildcard detection.
 * "/users/:id/posts" → ["/users/", ":id", "/posts"]
 */
function splitPath(path: string): string[] {
  const parts: string[] = []
  let i = 0

  while (i < path.length) {
    if (path[i] === ":") {
      // Dynamic param — consume until / or end
      let j = i + 1
      while (j < path.length && path[j] !== "/") j++
      parts.push(path.slice(i, j))
      i = j
    } else if (path[i] === "*") {
      // Wildcard — rest of path
      parts.push(path.slice(i))
      break
    } else {
      // Static — consume until : or * or end
      let j = i
      while (j < path.length && path[j] !== ":" && path[j] !== "*") j++
      parts.push(path.slice(i, j))
      i = j
    }
  }

  return parts
}

class Router {
  private root: Node = createNode("", NodeKind.Static)

  add(method: Method, path: string, handler: unknown): void {
    const segments = splitPath(path)

    // Pure static path — insert as a single radix node (fast path)
    if (segments.length === 1 && !segments[0]!.startsWith(":") && !segments[0]!.startsWith("*")) {
      this.insertStatic(this.root, segments[0]!, method, handler)
      return
    }

    // Mixed path with params/wildcards — walk segment by segment
    this.insertPath(method, segments, handler)
  }

  find(method: Method, path: string): RouteMatch | null {
    const params: Record<string, string> = {}
    const handler = this.lookup(this.root, path, 0, method, params)
    if (handler === null) return null
    return { handler, params }
  }

  // ---------------------------------------------------------------------------
  // Insertion
  // ---------------------------------------------------------------------------

  private insertPath(method: Method, segments: string[], handler: unknown): void {
    let current = this.root

    for (const segment of segments) {
      if (segment.startsWith(":")) {
        current = this.findOrCreateChild(current, segment, NodeKind.Param)
      } else if (segment.startsWith("*")) {
        current = this.findOrCreateChild(current, segment, NodeKind.Wildcard)
      } else {
        current = this.insertStaticAndReturn(current, segment)
      }
    }

    current.handlers[method] = handler
  }

  private insertStatic(parent: Node, segment: string, method: Method, handler: unknown): void {
    const node = this.insertStaticAndReturn(parent, segment)
    node.handlers[method] = handler
  }

  private insertStaticAndReturn(parent: Node, segment: string): Node {
    // Try to find an existing child with a common prefix
    for (let i = 0; i < parent.children.length; i++) {
      const child = parent.children[i]!
      if (child.kind !== NodeKind.Static) continue

      const prefixLen = commonPrefixLength(child.segment, segment)
      if (prefixLen === 0) continue

      if (prefixLen === child.segment.length && prefixLen === segment.length) {
        // Exact match
        return child
      }

      if (prefixLen === child.segment.length) {
        // segment is longer — recurse into child with remainder
        return this.insertStaticAndReturn(child, segment.slice(prefixLen))
      }

      // Split the existing child
      const splitChild = createNode(child.segment.slice(prefixLen), NodeKind.Static)
      splitChild.handlers = child.handlers
      splitChild.children = child.children

      child.segment = child.segment.slice(0, prefixLen)
      child.handlers = {}
      child.children = [splitChild]

      if (prefixLen === segment.length) {
        // The prefix IS the new segment
        return child
      }

      // Both diverge — add new child for the remainder
      const newChild = createNode(segment.slice(prefixLen), NodeKind.Static)
      child.children.push(newChild)
      return newChild
    }

    // No common prefix found — add as new child
    const newChild = createNode(segment, NodeKind.Static)
    parent.children.push(newChild)
    return newChild
  }

  private findOrCreateChild(parent: Node, segment: string, kind: NodeKind): Node {
    for (const child of parent.children) {
      if (child.kind === kind && child.segment === segment) return child
    }
    const node = createNode(segment, kind)
    parent.children.push(node)
    return node
  }

  // ---------------------------------------------------------------------------
  // Lookup
  // ---------------------------------------------------------------------------

  private lookup(
    node: Node,
    path: string,
    offset: number,
    method: Method,
    params: Record<string, string>,
  ): unknown | null {
    // Match static segment
    if (node.kind === NodeKind.Static && node.segment.length > 0) {
      const seg = node.segment
      if (path.length - offset < seg.length) return null
      for (let i = 0; i < seg.length; i++) {
        if (path.charCodeAt(offset + i) !== seg.charCodeAt(i)) return null
      }
      offset += seg.length
    }

    // If we've consumed the entire path, check for a handler
    if (offset === path.length) {
      const handler = node.handlers[method]
      if (handler !== undefined) return handler
      // No handler on this node — fall through to check children
    }

    // Try children: static first, then param, then wildcard
    for (const child of node.children) {
      if (child.kind === NodeKind.Static) {
        const result = this.lookup(child, path, offset, method, params)
        if (result !== null) return result
      }
    }

    for (const child of node.children) {
      if (child.kind === NodeKind.Param) {
        // Consume until next /
        let end = offset
        while (end < path.length && path.charCodeAt(end) !== 47 /* / */) end++
        if (end === offset) continue // empty param — skip

        const prev = params[child.paramName!]
        params[child.paramName!] = path.slice(offset, end)

        const result = this.lookup(child, path, end, method, params)
        if (result !== null) return result

        // Backtrack
        if (prev === undefined) {
          delete params[child.paramName!]
        } else {
          params[child.paramName!] = prev
        }
      }
    }

    for (const child of node.children) {
      if (child.kind === NodeKind.Wildcard) {
        params[child.paramName!] = path.slice(offset)
        const handler = child.handlers[method]
        if (handler !== undefined) return handler
      }
    }

    return null
  }
}

export { Router, type Method, type RouteMatch }
