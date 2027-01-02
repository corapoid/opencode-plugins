// Keep the project loaded on the shared service, even without a Desktop window.
import { Service } from "@opencode/client/service"
import { OpenCode } from "@opencode/client"
import { realpath } from "node:fs/promises"
import { setTimeout as delay } from "node:timers/promises"
import { Factory } from "../src/rpc.ts"

if (!process.argv[2]) throw Error("Pass the absolute path of the project")
const directory = await realpath(process.argv[2])
const controller = new AbortController()
for (const name of ["SIGINT", "SIGTERM"]) process.once(name, () => controller.abort())
let previous = ""
while (!controller.signal.aborted) {
  try {
    const endpoint = await Service.ensure()
    const service = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })
    const state = await service
      .rpc(Factory)
      .pilot({ action: "status" }, { location: { directory }, signal: controller.signal })
    if (state.failure) throw Error(state.failure)
    const message = `${directory}: ${state.mode}${state.paused ? " (paused)" : ""} ${state.log[0] ?? ""}`
    if (previous !== message) console.log(message)
    previous = message
  } catch (e) {
    if (!controller.signal.aborted) console.error("Factory unavailable; reconnecting:", e.message || e.type)
  }
  await delay(30000, undefined, { signal: controller.signal }).catch(() => {})
}
