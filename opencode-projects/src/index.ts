import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { Plugin } from "@opencode/plugin"
import { add, contextFor, describe, EMPTY, instruct, keysOf, LIMIT, parseSource, place, type Project, Refusal, remove } from "./project.ts"
import { ProjectRpc } from "./rpc.ts"
import { launch, type } from "./terminal.ts"

/**
 * Each open folder has the plugin with a state of its own. Here is what they share: who waits to change a project,
 * and whom to tell of a change.
 */
interface Shared {
  readonly turns: Map<string, Promise<unknown>>
  readonly told: Set<() => void>
}
const shared: Shared = ((globalThis as any)[Symbol.for("opencode-projects.shared.v1")] ??= { turns: new Map(), told: new Set() })

const text = (description: string) => ({ type: "string", minLength: 1, description }) as const
const object = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required, additionalProperties: false }) as any

export default Plugin.define({
  id: "opencode-projects",
  async setup(ctx) {
    const { location } = ctx
    const keys = keysOf(location)
    const own = [...new Set([location.project.directory, location.project.canonical, location.directory])]

    async function load(): Promise<Project> {
      for (const key of keys) {
        const found = await ctx.storage.get(key)
        if (found) return found as unknown as Project
      }
      return EMPTY
    }

    /** One change after the other, so that none is lost. */
    function update<T>(change: (project: Project) => { project: Project; result: T }): Promise<T> {
      const turn = keys[0]!
      const next = (shared.turns.get(turn) ?? Promise.resolve()).catch(() => {}).then(async () => {
        const { project, result } = change(await load())
        for (const key of keys) await ctx.storage.set(key, project as any)
        for (const tell of shared.told) tell()
        return result
      })
      shared.turns.set(turn, next)
      return next
    }

    // The server's own references give the repositories a name for `@` in prompts and keep the copies up to date.
    let known = await load()
    /** Names the user has in the configuration. */
    let reserved: string[] = []
    await ctx.reference.transform((editor) => {
      reserved = editor.list().map(([name]) => name)
      for (const { name, path, url } of known.repositories) {
        if (reserved.includes(name)) continue
        editor.add(name, (path ? { type: "local", path } : { type: "git", repository: url }) as Parameters<typeof editor.add>[1])
      }
    })

    const placed = async (project: Project) => {
      const { data } = await ctx.reference.list()
      const copies = new Map(data.filter((item) => item.source.type === "git").map((item) => [item.name, item.path as string]))
      return project.repositories.map((item) => place(item, copies))
    }

    await ctx.session.hook("context", async (event) => {
      const project = await load()
      const text = contextFor(location.project.directory, project, await placed(project))
      if (text) event.system.push({ type: "text", text })
    })

    const attach = (source: ReturnType<typeof parseSource>, description?: string) =>
      update((before) => {
        const { added, project } = add(before, source, description, reserved)
        return { project, result: added }
      })
    const change = (next: (project: Project) => Project) => update((before) => ({ project: next(before), result: undefined }))

    await ctx.tool.transform((editor) => {
      editor.add({
        name: "project_add_repository",
        description:
          "Add a repository to this project, for this and all later sessions. Use it only when the user asks to add a repository to the project. To work in a repository that is not on this machine, clone it first where the user wants it, then add its folder.",
        input: object(
          {
            source: text("Folder of the repository, or its git address for a copy that can only be read"),
            description: { type: "string", maxLength: LIMIT.description, description: "What it is for, in one sentence, when you know it" },
          },
          ["source"],
        ),
        options: { codemode: false },
        execute: async (input: any, context: any) => {
          const source = parseSource(input.source, location.directory, own)
          // The project's list is read by every later session, so it changes with the user's consent only.
          await ctx.permission.assert({
            sessionID: context.sessionID,
            agent: context.agent,
            source: { type: "tool", messageID: context.messageID, id: context.id },
            ...(source.path ? { action: "external_directory", resources: [`${source.path}/*`] } : { action: "project_add_repository", resources: [source.url!] }),
          })
          const added = await attach(source, input.description)
          return { content: `Added ${added.name} to the project: ${added.path ?? `${added.url}. The server is downloading a copy of it.`}` }
        },
      } as any)
      editor.add({
        name: "project_remove_repository",
        description: "Take a repository off this project's list. Its files stay. Use it only when the user asks for it.",
        input: object({ name: text("Its name in the project") }, ["name"]),
        options: { codemode: false },
        execute: async (input: any) => {
          await change((project) => remove(project, input.name))
          return { content: `${input.name} is no longer in the project. Its files are untouched.` }
        },
      } as any)
    })

    /** Only one is kept ready, so that drafts nobody sends leave no folders behind. */
    function scratch(used: string): Promise<string> {
      const next = (shared.turns.get("scratch") ?? Promise.resolve()).catch(() => {}).then(async () => {
        const spare = ((await ctx.storage.get("scratch")) as { folder?: string } | undefined)?.folder
        if (spare && spare !== used && existsSync(spare)) return spare
        const folder = path.join(process.env.XDG_DATA_HOME || path.join(homedir(), ".local", "share"), "opencode", "scratch", randomUUID())
        await mkdir(folder, { recursive: true })
        await ctx.storage.set("scratch", { folder })
        return folder
      })
      shared.turns.set("scratch", next)
      return next
    }

    const answer = async () => {
      const project = await load()
      return { instructions: project.instructions, repositories: await placed(project) }
    }
    const refusable = (run: (input: any) => Promise<unknown>) => async (input: any, context: any) => {
      try {
        return await run(input)
      } catch (error) {
        if (error instanceof Refusal) return context.error("refused", error.message, { code: error.code })
        throw error
      }
    }
    const handle = (run: (input: any) => Promise<unknown>) => refusable((input) => run(input).then(answer))
    const rpc = await ctx.rpc.register(ProjectRpc, {
      get: handle(async () => {}),
      instruct: handle((input) => change((project) => instruct(project, input.instructions))),
      add: handle(async (input) => attach(parseSource(input.source, location.directory, own))),
      describe: handle((input) => change((project) => describe(project, input.name, input.description))),
      remove: handle((input) => change((project) => remove(project, input.name))),
      launch: refusable((input) => launch(input.folder)),
      type: refusable(async (input) => {
        await type(input.name, input.input)
        return {}
      }),
      scratch: async (input: any) => ({ folder: await scratch(input.used) }),
    } as any)

    const tell = () =>
      void (async () => {
        const next = await load()
        if (JSON.stringify(next) === JSON.stringify(known)) return
        known = next
        await ctx.reference.reload()
        await rpc.events.emit("updated", {})
      })().catch((error) => console.error("[opencode-projects]", error))
    shared.told.add(tell)
    return () => void shared.told.delete(tell)
  },
})
