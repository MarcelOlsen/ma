export interface CookieOptions {
  maxAge?: number
  expires?: Date
  domain?: string
  path?: string
  secure?: boolean
  httpOnly?: boolean
  sameSite?: "strict" | "lax" | "none"
}

export function parseCookies(header: string | null): Record<string, string> {
  if (!header) return {}
  const result: Record<string, string> = {}
  for (const part of header.split(";")) {
    const idx = part.indexOf("=")
    if (idx === -1) continue
    const name = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    if (name) result[decodeURIComponent(name)] = decodeURIComponent(value)
  }
  return result
}

export function serializeCookie(name: string, value: string, opts: CookieOptions = {}): string {
  let s = `${encodeURIComponent(name)}=${encodeURIComponent(value)}`
  if (opts.maxAge !== undefined) s += `; Max-Age=${opts.maxAge}`
  if (opts.expires) s += `; Expires=${opts.expires.toUTCString()}`
  if (opts.domain) s += `; Domain=${opts.domain}`
  s += `; Path=${opts.path ?? "/"}`
  if (opts.secure) s += "; Secure"
  if (opts.httpOnly) s += "; HttpOnly"
  if (opts.sameSite) {
    const map = { strict: "Strict", lax: "Lax", none: "None" } as const
    s += `; SameSite=${map[opts.sameSite]}`
  }
  return s
}
