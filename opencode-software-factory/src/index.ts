import { Plugin } from "@opencode/plugin"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { catalog, document, roles, save, library } from "./files.ts"
import { Factory } from "./rpc.ts"
import { runner } from "./runner.ts"

async function attempt<T>(action: () => Promise<T>) {
  try {
    return await action()
  } catch (e) {
    return { failure: e instanceof Error ? e.message.slice(0, 240) : "Factory error" }
  }
}

export default Plugin.define({
  id: "opencode-software-factory",
  async setup(ctx) {
    const root = ctx.location.directory
    const gh = async (...args: string[]) => {
      try {
        return (
          await promisify(execFile)("gh", args, {
            cwd: root,
            timeout: 25000,
            env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_REPO: "" },
          })
        ).stdout
      } catch {
        throw Error("GitHub CLI unavailable. Check gh auth status, repository and access.")
      }
    }
    let notify = () => {}
    const pilot = await runner(ctx, gh, () => notify())
    const registration = await ctx.rpc.register(Factory, {
      configure: (input) => attempt(() => pilot.configure(input as import("./plan.ts").Policy)),
      pilot: (input) => attempt(() => pilot.control((input as { action: string }).action)),
      catalog: () => attempt(() => catalog(root)),
      library: () => attempt(async () => ({ cards: await library(root) })),
      read: (input) => attempt(() => document(root, (input as { path: string }).path)),
      save: (input) =>
        attempt(async () => {
          const { path, version, body, ...settings } = input as {
            path: string
            version: string
            body: string
            model?: string
            steps?: string
          }
          return save(root, path, version, body, settings)
        }),
      start: (input) =>
        attempt(async () => {
          const { agent, text } = input as { agent: string; text: string }
          if (!Object.hasOwn(roles, agent) || !text.trim()) throw Error("Select an agent and enter a task")
          const doc = await document(root, `.opencode/agents/${agent}.md`)
          if (!doc.version) throw Error("Save the OpenCode agent first")
          const list = await ctx.agent.list()
          if (!("data" in list ? list.data : list).some((a) => a.id === agent && a.mode !== "subagent"))
            throw Error("Agent is not available as a primary agent yet. Try /reload.")
          const session = await ctx.session.create({
            agent,
            title: `Factory · ${agent}`,
            location: { directory: root },
          })
          await ctx.session.prompt({ sessionID: session.id, text })
          return { session: session.id }
        }),
      board: () =>
        attempt(async () => {
          const issues = JSON.parse(await gh("issue", "list", "--limit", "50", "--json", "number,title,url,labels"))
          const checks = JSON.parse(
            await gh("run", "list", "--limit", "5", "--json", "displayTitle,status,conclusion,url").catch(() => "null"),
          )
          return { issues, checks }
        }),
      ticket: (input) =>
        attempt(async () => {
          const { title, body } = input as { title: string; body: string }
          if (!title.trim() || title.length > 200) throw Error("Invalid issue title")
          return { url: (await gh("issue", "create", "--title", title, "--body", body)).trim() }
        }),
    })
    notify = () => void registration.events.emit("pilot", {}).catch(() => {})
    await ctx.command.transform((editor) =>
      editor.add({
        name: "factory",
        description: "List project agents and skills",
        async execute({ sessionID }) {
          const { agents, skills } = await catalog(root)
          const text = [agents.join(" → "), ...skills].join("\n")
          await ctx.session.synthetic({ sessionID, text, description: text, resume: false })
        },
      }),
    )
    return pilot.dispose
  },
})
