import { Plugin } from "@opencode/plugin"
import { unwatchFile, watchFile } from "node:fs"
import { hostsFile, makeAccounts, makeRun, Refusal } from "./gh.ts"
import { GitHubAccount } from "./rpc.ts"

export default Plugin.define({
  id: "opencode-github-account",
  async setup(ctx) {
    const { gh } = ctx.options as { gh?: unknown }
    const accounts = makeAccounts(makeRun(typeof gh === "string" && gh ? gh : "gh"))

    const answer = async (context: any, work: () => Promise<unknown>) => {
      try {
        return { accounts: await work() } as any
      } catch (error) {
        return context.error("refused", error instanceof Error ? error.message : String(error), error instanceof Refusal ? { code: error.code } : {})
      }
    }
    const rpc = await ctx.rpc.register(GitHubAccount, {
      list: (_, context) => answer(context, accounts.list),
      switch: (input, context) => {
        const { host, login } = input as { host: string; login: string }
        return answer(context, () => accounts.switch(host, login))
      },
    })

    // `gh auth switch` in a terminal counts too.
    const file = hostsFile()
    const changed = () => void rpc.events.emit("changed", {}).catch(() => {})
    watchFile(file, { interval: 2000, persistent: false }, changed)
    return () => unwatchFile(file, changed)
  },
})
