import { Plugin } from "@opencode/plugin"
import { version } from "../package.json"
import { makeAgents } from "./agents.ts"
import { AgentsRpc } from "./rpc.ts"
import { lookOnlyIn } from "./run.ts"

/**
 * Each project of the server loads the plugin, and they share the machine. By version, as the server goes on
 * with what an older version of the plugin left there.
 */
const shared: Record<string, ReturnType<typeof makeAgents>> = ((globalThis as any)[Symbol.for("opencode-agent-updates")] ??= {})

export default Plugin.define({
  id: "opencode-agent-updates",
  async setup(ctx) {
    const { origin, folders } = ctx.options as { origin?: unknown; folders?: unknown }
    if (Array.isArray(folders)) lookOnlyIn(folders.map(String))
    const agents = (shared[version] ??= makeAgents(typeof origin === "string" ? { origin } : {}))
    await ctx.rpc.register(AgentsRpc, {
      list: async (input) => (await agents.list((input as { fresh?: boolean }).fresh)) as any,
      update: async (input) => ({ started: agents.update((input as { ids: string[] }).ids) }) as any,
    })
  },
})
