import { describe, test, expect } from "bun:test"
import { Type } from "@sinclair/typebox"
import { Ma } from "../src/core/app"
import { serve } from "../src/adapters/bun"

/** Connect a WebSocket and resolve/reject based on the first message received. */
function wsConnect(url: string): {
  ws: WebSocket
  nextMessage: () => Promise<unknown>
  waitOpen: () => Promise<void>
} {
  const ws = new WebSocket(url)
  const messages: unknown[] = []
  const waiters: Array<(v: unknown) => void> = []

  ws.onmessage = (e) => {
    const data = JSON.parse(e.data as string)
    const resolve = waiters.shift()
    if (resolve) resolve(data)
    else messages.push(data)
  }

  const nextMessage = () =>
    new Promise<unknown>((resolve) => {
      const queued = messages.shift()
      if (queued !== undefined) resolve(queued)
      else waiters.push(resolve)
    })

  const waitOpen = () =>
    new Promise<void>((resolve) => {
      if (ws.readyState === WebSocket.OPEN) resolve()
      else ws.addEventListener("open", () => resolve(), { once: true })
    })

  return { ws, nextMessage, waitOpen }
}

describe("app.ws()", () => {
  test("open handler is called on connect", async () => {
    let opened = false
    const app = new Ma().ws("/chat", {
      open() { opened = true },
    })

    const server = serve(app, { port: 0 })
    const { ws, waitOpen } = wsConnect(`ws://localhost:${server.port}/chat`)
    await waitOpen()
    expect(opened).toBe(true)
    ws.close()
    server.stop()
  })

  test("message handler receives and can echo data", async () => {
    const app = new Ma().ws("/echo", {
      message(ws, data) {
        ws.send(JSON.stringify(data))
      },
    })

    const server = serve(app, { port: 0 })
    const { ws, nextMessage, waitOpen } = wsConnect(`ws://localhost:${server.port}/echo`)
    await waitOpen()

    ws.send(JSON.stringify({ hello: "world" }))
    const reply = await nextMessage()
    expect(reply).toEqual({ hello: "world" })

    ws.close()
    server.stop()
  })

  test("typed schema — message data is validated", async () => {
    const app = new Ma().ws("/typed", {
      receive: Type.Object({ text: Type.String() }),
      message(ws, data) {
        // data.text is typed as string here
        ws.send(JSON.stringify({ echo: data.text }))
      },
    })

    const server = serve(app, { port: 0 })
    const { ws, nextMessage, waitOpen } = wsConnect(`ws://localhost:${server.port}/typed`)
    await waitOpen()

    ws.send(JSON.stringify({ text: "hello" }))
    const reply = await nextMessage()
    expect(reply).toEqual({ echo: "hello" })

    ws.close()
    server.stop()
  })

  test("invalid message closes connection with code 1008", async () => {
    const app = new Ma().ws("/typed", {
      receive: Type.Object({ text: Type.String() }),
      message(ws, data) { ws.send(JSON.stringify(data)) },
    })

    const server = serve(app, { port: 0 })
    const { ws, waitOpen } = wsConnect(`ws://localhost:${server.port}/typed`)
    await waitOpen()

    const closedCode = await new Promise<number>((resolve) => {
      ws.onclose = (e) => resolve(e.code)
      ws.send(JSON.stringify({ wrong: 123 }))  // missing 'text'
    })

    expect(closedCode).toBe(1008)
    server.stop()
  })

  test("context from derive() is available in handlers", async () => {
    const app = new Ma()
      .derive(() => ({ greeting: "hi from derive" }))
      .ws("/ctx", {
        message(ws, _data, ctx) {
          ws.send(JSON.stringify({ msg: ctx.get("greeting") }))
        },
      })

    const server = serve(app, { port: 0 })
    const { ws, nextMessage, waitOpen } = wsConnect(`ws://localhost:${server.port}/ctx`)
    await waitOpen()

    ws.send(JSON.stringify({}))
    const reply = await nextMessage()
    expect(reply).toEqual({ msg: "hi from derive" })

    ws.close()
    server.stop()
  })

  test("path params are available in context", async () => {
    const app = new Ma().ws("/rooms/:roomId", {
      open(ws, ctx) {
        ws.send(JSON.stringify({ room: ctx.params.roomId }))
      },
    })

    const server = serve(app, { port: 0 })
    const { ws, nextMessage, waitOpen } = wsConnect(`ws://localhost:${server.port}/rooms/lobby`)
    await waitOpen()

    const msg = await nextMessage()
    expect(msg).toEqual({ room: "lobby" })

    ws.close()
    server.stop()
  })

  test("close handler is called on disconnect", async () => {
    let closedCode = 0
    const app = new Ma().ws("/chat", {
      close(_ws, code) { closedCode = code },
    })

    const server = serve(app, { port: 0 })
    const { ws, waitOpen } = wsConnect(`ws://localhost:${server.port}/chat`)
    await waitOpen()

    await new Promise<void>((resolve) => {
      ws.onclose = () => resolve()
      ws.close(1000)
    })

    // Give the close handler time to run
    await new Promise((r) => setTimeout(r, 10))
    expect(closedCode).toBe(1000)
    server.stop()
  })

  // ---------------------------------------------------------------------------
  // Bidirectional typed WebSocket
  // ---------------------------------------------------------------------------

  test("typed send: ws.send() auto-stringifies objects", async () => {
    const app = new Ma().ws("/typed-send", {
      send: Type.Object({ echo: Type.String(), from: Type.String() }),
      message(ws, data) {
        const text = typeof data === "string" ? data : String(data)
        // ws.send() accepts { echo: string, from: string } — auto-stringified
        ws.send({ echo: text, from: "server" })
      },
    })

    const server = serve(app, { port: 0 })
    const { ws, nextMessage, waitOpen } = wsConnect(`ws://localhost:${server.port}/typed-send`)
    await waitOpen()

    ws.send("hello")
    const reply = await nextMessage()
    expect(reply).toEqual({ echo: "hello", from: "server" })

    ws.close()
    server.stop()
  })

  test("bidirectional: receive validates, send auto-stringifies", async () => {
    const app = new Ma().ws("/bidir", {
      receive: Type.Object({ type: Type.Literal("ping"), seq: Type.Number() }),
      send: Type.Object({ type: Type.Literal("pong"), seq: Type.Number() }),
      message(ws, data) {
        // data.type is "ping", data.seq is number — typed from receive schema
        ws.send({ type: "pong", seq: data.seq })
      },
    })

    const server = serve(app, { port: 0 })
    const { ws, nextMessage, waitOpen } = wsConnect(`ws://localhost:${server.port}/bidir`)
    await waitOpen()

    ws.send(JSON.stringify({ type: "ping", seq: 1 }))
    const reply = await nextMessage()
    expect(reply).toEqual({ type: "pong", seq: 1 })

    ws.send(JSON.stringify({ type: "ping", seq: 42 }))
    const reply2 = await nextMessage()
    expect(reply2).toEqual({ type: "pong", seq: 42 })

    ws.close()
    server.stop()
  })

  test("bidirectional: invalid receive message closes connection", async () => {
    const app = new Ma().ws("/bidir-strict", {
      receive: Type.Object({ action: Type.String() }),
      send: Type.Object({ result: Type.String() }),
      message(ws, data) {
        ws.send({ result: data.action })
      },
    })

    const server = serve(app, { port: 0 })
    const { ws, waitOpen } = wsConnect(`ws://localhost:${server.port}/bidir-strict`)
    await waitOpen()

    const closedCode = await new Promise<number>((resolve) => {
      ws.onclose = (e) => resolve(e.code)
      ws.send(JSON.stringify({ wrong: "field" }))  // missing 'action'
    })

    expect(closedCode).toBe(1008)
    server.stop()
  })

  test("typed send in open handler", async () => {
    const app = new Ma().ws("/welcome", {
      send: Type.Object({ message: Type.String() }),
      open(ws) {
        ws.send({ message: "welcome!" })
      },
    })

    const server = serve(app, { port: 0 })
    const { ws, nextMessage, waitOpen } = wsConnect(`ws://localhost:${server.port}/welcome`)
    await waitOpen()

    const msg = await nextMessage()
    expect(msg).toEqual({ message: "welcome!" })

    ws.close()
    server.stop()
  })
})
