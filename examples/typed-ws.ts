/**
 * Example — Bidirectional typed WebSocket.
 *
 * Demonstrates:
 *   - `receive` schema types incoming messages (validated at runtime)
 *   - `send` schema types outgoing messages (ws.send() auto-stringifies)
 *   - Full type safety in both directions — no manual JSON.stringify
 *   - Invalid incoming messages close with code 1008
 *
 * Run: bun run examples/typed-ws.ts
 */

import { Ma } from "../src"
import { serve } from "../src/adapters/bun"
import { Type } from "@sinclair/typebox"

// ---------------------------------------------------------------------------
// 1. Chat server with typed protocol
// ---------------------------------------------------------------------------

const app = new Ma()
  .ws("/chat", {
    // Client → Server: what the client can send
    receive: Type.Object({
      type: Type.Union([Type.Literal("join"), Type.Literal("message")]),
      text: Type.String(),
    }),

    // Server → Client: what the server can send
    send: Type.Object({
      type: Type.Union([Type.Literal("welcome"), Type.Literal("broadcast")]),
      text: Type.String(),
      from: Type.String(),
    }),

    open(ws) {
      // ws.send() accepts { type, text, from } — auto-stringified
      ws.send({ type: "welcome", text: "Connected!", from: "system" })
    },

    message(ws, data) {
      // data.type and data.text are typed from the receive schema
      if (data.type === "join") {
        ws.send({ type: "broadcast", text: `${data.text} joined`, from: "system" })
      } else {
        ws.send({ type: "broadcast", text: data.text, from: "user" })
      }
    },
  })

// ---------------------------------------------------------------------------
// 2. Start server & test
// ---------------------------------------------------------------------------

const server = serve(app, { port: 4008 })
console.log(`server on ws://localhost:${server.port}/chat`)

// Connect and interact
const ws = new WebSocket(`ws://localhost:${server.port}/chat`)

const messages: unknown[] = []

ws.onmessage = (e) => {
  const msg = JSON.parse(e.data as string)
  messages.push(msg)
  console.log("received:", msg)
}

await new Promise<void>((resolve) => {
  ws.onopen = () => resolve()
})

// Should receive welcome message
await new Promise((r) => setTimeout(r, 50))

// Send a join
ws.send(JSON.stringify({ type: "join", text: "Alice" }))
await new Promise((r) => setTimeout(r, 50))

// Send a message
ws.send(JSON.stringify({ type: "message", text: "Hello everyone!" }))
await new Promise((r) => setTimeout(r, 50))

console.log("\nAll messages received:", messages)

ws.close()
server.stop()
