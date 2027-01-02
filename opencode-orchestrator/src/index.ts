import { Plugin } from "@opencode/plugin"
import { instructForeignAgents, registerAgents } from "./agents.ts"
import { AGENT, makeEngine } from "./engine.ts"
import { Refusal } from "./refusal.ts"
import { messages, parseLang } from "./i18n.ts"
import { parseOptions } from "./options.ts"
import { parseSettings } from "./stages.ts"
import { Fleet } from "./rpc.ts"
import { describeFleet, registerTools } from "./tools.ts"

export default Plugin.define({
  id: "opencode-orchestrator",
  async setup(ctx) {
    const options = parseOptions(ctx.options)
    let changed = () => {}
    const engine = makeEngine(ctx, options, { changed: () => changed() })

    await registerAgents(ctx, engine, options)
    await instructForeignAgents(ctx, engine, options)
    const t = messages(await engine.store.lang())
    await registerTools(ctx, engine)
    await ctx.session.hook("experimental.idle", (event) =>
      // An error here would fail the worker's turn.
      engine.onIdle(event.sessionID, event.background.filter((work) => work.sessionID === event.sessionID).length).catch(
        (error) => console.error("[opencode-orchestrator] idle hook", error),
      ),
    )
    await ctx.command.transform((editor) => {
      editor.add({
        name: "orchestrate",
        description: t.orchestrate(),
        execute: async ({ sessionID, prompt, delivery }) => {
          await ctx.session.switchAgent({ sessionID, agent: AGENT.orchestrator })
          await ctx.session.prompt({ ...prompt, sessionID, delivery } as Parameters<typeof ctx.session.prompt>[0])
        },
      })
      editor.add({
        name: "fleet",
        description: t.fleet(),
        execute: async ({ sessionID }) => {
          const text = describeFleet(await engine.store.workers(), await engine.store.followUps())
          await ctx.session.synthetic({ sessionID, text: `Current fleet:\n${text}`, description: text, resume: false })
        },
      })
    })

    const refuse = (handlers: Record<string, (input: any) => Promise<any>>) =>
      Object.fromEntries(
        Object.entries(handlers).map(([name, handler]) => [
          name,
          async (input: unknown, context: any) => {
            try {
              return await handler(input)
            } catch (error) {
              const reason = error instanceof Refusal ? { code: error.code, params: error.params } : {}
              return context.error("refused", error instanceof Error ? error.message : String(error), reason)
            }
          },
        ]),
      ) as any

    const rpc = await ctx.rpc.register(Fleet, refuse({
      list: async (input) => {
        const { lang } = input
        if (lang) await engine.store.saveLang(parseLang(lang))
        return { workers: await engine.cards() }
      },
      stop: async (input) => ({ id: (await engine.stop(input.id)).id }),
      retry: async ({id}) => {
        const worker=await engine.store.worker(id)
        if(!worker || worker.ended || worker.activity!=="failed" || worker.kind!=="worker" || worker.waiting.length)
          throw new Error("Only failed workers can resume")
        await engine.send(id,"Resume the interrupted ticket. Check previous work and CI before continuing. Do not duplicate a PR.")
        return {id}
      },
      mergeReviewed: async ({id, head}) => {
        if (!head) throw new Error("Expected reviewed commit")
        await engine.merge(id, head)
        return {id}
      },
      merge: async (input) => {
        const { id } = input
        await engine.merge(id)
        return { id }
      },
      beforeReview: ({id,head,required})=>engine.beforeReview(id,head,required),
      review: async (input) => {
        const worker = await engine.store.worker(input.id)
        if (!worker) throw new Refusal("gone", "There is no such worker.")
        return { id: (await engine.startReview({ orchestrator: worker.orchestrator, subject: worker.id,head:input.head })).id }
      },
      issues: async (input) => {
        const { state, after } = input
        const page = await engine.issues(state, after)
        // The text is read again when work on an issue starts; a list of them doesn't need it.
        return { ...page, issues: page.issues.map(({ body: _, ...issue }) => issue) }
      },
      startIssue: async (input) => {
        const { number, session, factoryModel } = input
        return { id: (await engine.startIssue(number, session, factoryModel)).id }
      },
      settings: async () => ({ settings: await engine.settings(), ...(await engine.choices()) }),
      saveSettings: async (input) => {
        const next = parseSettings(input.settings, options)
        await engine.store.saveSettings(next)
        return { settings: next }
      },
    }))
    changed = () => void rpc.events.emit("updated", {}).catch(() => {})

    return engine.start()
  },
})
