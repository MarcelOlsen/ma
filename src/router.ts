/**
 * Segment trie router: exact-match map for static paths, one tree walk with
 * backtracking for the rest. Static segments beat :params beat trailing *.
 */
export interface RouteMatch<T> {
  store: T
  params: Record<string, string>
}

interface Node<T> {
  children: Map<string, Node<T>> | null
  /** param name → subtree (multiple names at one position backtrack in insertion order) */
  params: Map<string, Node<T>> | null
  wildcard: T | null
  store: T | null
}

function makeNode<T>(): Node<T> {
  return { children: null, params: null, wildcard: null, store: null }
}

export class Router<T> {
  #static = new Map<string, T>()
  #roots = new Map<string, Node<T>>()

  add(method: string, path: string, store: T): void {
    if (!path.includes(":") && !path.includes("*")) {
      this.#static.set(`${method} ${path}`, store)
      return
    }
    let node = this.#roots.get(method)
    if (!node) {
      node = makeNode<T>()
      this.#roots.set(method, node)
    }
    const segments = path.split("/").slice(1)
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i] as string
      if (seg === "*") {
        if (i !== segments.length - 1) throw new Error(`"*" must be the last segment: ${path}`)
        node.wildcard = store
        return
      }
      if (seg.startsWith(":")) {
        node.params ??= new Map()
        const name = seg.slice(1)
        let next = node.params.get(name)
        if (!next) {
          next = makeNode<T>()
          node.params.set(name, next)
        }
        node = next
      } else {
        node.children ??= new Map()
        let next = node.children.get(seg)
        if (!next) {
          next = makeNode<T>()
          node.children.set(seg, next)
        }
        node = next
      }
    }
    node.store = store
  }

  find(method: string, path: string): RouteMatch<T> | null {
    const exact = this.#static.get(`${method} ${path}`)
    if (exact !== undefined) return { store: exact, params: {} }
    const root = this.#roots.get(method)
    if (!root) return null
    return walk(root, path.split("/").slice(1), 0)
  }
}

function walk<T>(node: Node<T>, segments: string[], index: number): RouteMatch<T> | null {
  if (index === segments.length) {
    return node.store === null ? null : { store: node.store, params: {} }
  }
  const seg = segments[index] as string

  const child = node.children?.get(seg)
  if (child) {
    const match = walk(child, segments, index + 1)
    if (match) return match
  }

  if (seg !== "" && node.params) {
    for (const [name, next] of node.params) {
      const match = walk(next, segments, index + 1)
      if (match) {
        match.params[name] = seg
        return match
      }
    }
  }

  if (node.wildcard !== null) {
    return { store: node.wildcard, params: { "*": segments.slice(index).join("/") } }
  }

  return null
}
