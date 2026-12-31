import { Plugin } from "@opencode/plugin"
import { cancel, check, install, list, look, type Memory, OWN, remove, toggle, update, type Waiting } from "./manage.ts"
import { Refusal } from "./refusal.ts"
import { PluginsRpc } from "./rpc.ts"

/** Each open folder has the plugin with a state of its own. This is for all of them, and for the next version of it. */
const shared: { waiting: Map<string, Waiting>; turn: Promise<unknown> } = ((globalThis as any)[Symbol.for("opencode-plugins.shared.v1")] ??= { waiting: new Map(), turn: Promise.resolve() })

export default Plugin.define({
  id: OWN,
  async setup(ctx) {
    const { waiting } = shared
    const place = { directory: ctx.location.directory, project: ctx.location.project.id }
    const memory: Memory = { get: (key) => ctx.storage.get(key), set: (key, value) => ctx.storage.set(key, value) }

    /** One change after the other, as they write the same file. */
    const alone = <T>(change: () => Promise<T>) => {
      const next = shared.turn.catch(() => {}).then(change)
      shared.turn = next
      return next
    }
    const handle = (method: (input: any) => Promise<unknown>) => async (input: any, context: any) => {
      try {
        return (await method(input)) ?? {}
      } catch (error) {
        if (error instanceof Refusal) return context.error("refused", error.message, { code: error.code, detail: error.detail })
        throw error
      }
    }
    // For the window only. An agent has no tool for this: a plugin runs with all the rights of the user.
    await ctx.rpc.register(PluginsRpc, {
      list: handle(() => list(memory, place)),
      look: handle((input) => look(input.source, waiting)),
      install: handle((input) => alone(() => install(input.token, input.skills, waiting, memory))),
      // Not in turn with changes: it may wait for the network, and changes nothing.
      check: handle((input) => check(input.force, memory)),
      update: handle((input) => alone(() => update(input.target, waiting, memory))),
      cancel: handle((input) => cancel(input.token, waiting)),
      remove: handle((input) => alone(() => remove(input.kind, input.id, input.target, memory, place))),
      toggle: handle((input) => alone(() => toggle(input.kind, input.id, input.target, input.on, memory, place))),
    } as any)
  },
})
