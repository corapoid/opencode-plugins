import { Plugin } from "@opencode/plugin"
import { homedir } from "node:os"
import { version } from "../package.json"
import { makeAws } from "./aws.ts"
import { AwsRpc } from "./rpc.ts"

/**
 * Each project of the server loads the plugin, and they share the machine. By version, as the server goes on
 * with what an older version of the plugin left there.
 */
const shared: Record<string, ReturnType<typeof makeAws>> = ((globalThis as any)[Symbol.for("opencode-aws")] ??= {})

export default Plugin.define({
  id: "opencode-aws",
  async setup(ctx) {
    const { folders } = ctx.options as { folders?: unknown }
    const aws = (shared[version] ??= makeAws({ home: homedir(), env: process.env, ...(Array.isArray(folders) ? { folders: folders.map(String) } : {}) }))
    const id = (input: unknown) => (input as { id: string }).id
    const rpc = await ctx.rpc.register(AwsRpc, {
      list: async () => aws.list() as any,
      login: async (input) => aws.login(id(input)) as any,
      cancel: async (input) => aws.cancel(id(input)) as any,
      copy: async (input) => (await aws.copy(id(input))) as any,
      check: async () => (await aws.check()) as any,
    })
    return aws.listen(() => void rpc.events.emit("changed", {}).catch(() => {}))
  },
})
