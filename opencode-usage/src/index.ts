import { Plugin } from "@opencode/plugin"
import { UsageRpc } from "./rpc.ts"
import { sourcesOf, usageOf, type Login, type Options, type Provider } from "./sources.ts"

export default Plugin.define({
  id: "opencode-usage",
  async setup(ctx) {
    const given = ctx.options as Record<string, unknown>
    const text = (name: string) => (typeof given[name] === "string" && given[name] ? (given[name] as string) : undefined)
    const origin = text("origin")
    const options: Options = { claude: text("claude") ?? "claude", codex: text("codex") ?? "codex", ...(origin ? { origin } : {}) }

    const providers = async () => (await ctx.provider.list()).data as unknown as Provider[]
    const loginOf = async (provider: Provider) => {
      const connection = await ctx.integration.connection.active(provider.integrationID ?? provider.id)
      return connection ? ((await ctx.integration.connection.resolve(connection)) as Login | undefined) : undefined
    }

    await ctx.rpc.register(UsageRpc, {
      sources: async () => ({ sources: sourcesOf(await providers()) }) as any,
      usage: async (input) => {
        const { id, fresh } = input as { id: string; fresh?: boolean }
        const provider = (await providers()).find((item) => item.id === id)
        if (!provider) return { usage: { meters: [], problem: "unsupported", at: Date.now() } } as any
        try {
          return { usage: await usageOf(provider, await loginOf(provider), options, fresh) } as any
        } catch {
          // A sign-in that can't be renewed.
          return { usage: { meters: [], problem: "signed_out", at: Date.now() } } as any
        }
      },
    })
  },
})
