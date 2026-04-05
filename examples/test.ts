import { Ma, mc } from "../src"

const app = new Ma().get("/hello", () => ({ hello: "world" }))

const api = mc<typeof app>("http://localhost:3000")

const data = await api.hello.get().then((r) => r.json())
console.log(data)
