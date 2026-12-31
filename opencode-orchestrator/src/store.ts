import { type Lang, parseLang } from "./i18n.ts"
import type { FollowUp, Worker } from "./types.ts"

export interface KV {
  readonly get: (key: string) => Promise<any>
  readonly set: (key: string, value: any) => Promise<void>
  readonly remove: (key: string) => Promise<void>
  readonly scan: (options: { prefix: string; after?: string; limit?: number }) => Promise<{
    readonly entries: readonly { readonly key: string; readonly value: any }[]
    readonly next?: string
  }>
}

/**
 * The plugin runs once per open folder, so every worktree has its own copy with its own module state. What the copies
 * share lives on `globalThis`: one lock and one leader per project.
 */
interface Shared {
  readonly locks: Map<string, Promise<unknown>>
  readonly leaders: Map<string, { readonly token: object; readonly lead: () => void }[]>
}
const KEY = Symbol.for("opencode-orchestrator.shared.v1")
const shared: Shared = ((globalThis as any)[KEY] ??= { locks: new Map(), leaders: new Map() })

export function withLock<T>(name: string, body: () => Promise<T>): Promise<T> {
  const before = shared.locks.get(name) ?? Promise.resolve()
  const result = before.then(body, body)
  const settled = result.then(
    () => {},
    () => {},
  )
  shared.locks.set(name, settled)
  void settled.then(() => {
    if (shared.locks.get(name) === settled) shared.locks.delete(name)
  })
  return result
}

/** Runs `lead` in one copy per project, and in the next copy when that one unloads. */
export function electLeader(project: string, lead: () => void) {
  const queue = shared.leaders.get(project) ?? []
  shared.leaders.set(project, queue)
  const entry = { token: {}, lead }
  queue.push(entry)
  if (queue[0] === entry) lead()
  return () => {
    const first = queue[0] === entry
    const at = queue.indexOf(entry)
    if (at >= 0) queue.splice(at, 1)
    if (first) queue[0]?.lead()
  }
}

export function makeStore(kv: KV, projectID: string, changed: () => void) {
  const workerKey = (id: string) => `worker/${projectID}/${id}`
  const followKey = (id: string) => `follow-up/${projectID}/${id}`
  const all = async <T>(prefix: string): Promise<T[]> => {
    const out: T[] = []
    let after: string | undefined
    do {
      const page = await kv.scan({ prefix, after, limit: 100 })
      out.push(...page.entries.map((entry) => entry.value as T))
      after = page.next
    } while (after)
    return out
  }
  return {
    nextID: () =>
      withLock(`${projectID}:seq`, async () => {
        const next = ((await kv.get(`seq/${projectID}`)) ?? 0) + 1
        await kv.set(`seq/${projectID}`, next)
        return next as number
      }),
    workers: async () => (await all<Worker>(`worker/${projectID}/`)).sort((a, b) => a.createdAt - b.createdAt),
    worker: async (id: string) => (await kv.get(workerKey(id))) as Worker | undefined,
    bySession: async (session: string) => {
      const id = await kv.get(`session/${session}`)
      return id ? ((await kv.get(workerKey(id))) as Worker | undefined) : undefined
    },
    add: async (worker: Worker) => {
      await kv.set(workerKey(worker.id), worker as any)
      await kv.set(`session/${worker.session}`, worker.id)
      changed()
    },
    /** Reads, edits and writes one worker with nothing in between. Returns the new value. */
    update: (id: string, edit: (worker: Worker) => void) =>
      withLock(workerKey(id), async () => {
        const worker = structuredClone(await kv.get(workerKey(id))) as Worker | undefined
        if (!worker) return undefined
        const before = JSON.stringify(worker)
        edit(worker)
        // The store holds JSON, which has no undefined.
        const after = JSON.stringify(worker)
        if (after !== before) {
          await kv.set(workerKey(id), JSON.parse(after))
          changed()
        }
        return worker
      }),
    settings: () => kv.get(`settings/${projectID}`),
    saveSettings: async (value: unknown) => {
      await kv.set(`settings/${projectID}`, value)
      changed()
    },
    /** The interface language is the user's, not the project's. */
    lang: async () => parseLang(await kv.get("lang")),
    saveLang: async (lang: Lang) => {
      if ((await kv.get("lang")) !== lang) await kv.set("lang", lang)
    },
    followUps: () => all<FollowUp>(`follow-up/${projectID}/`),
    addFollowUp: (item: FollowUp) => kv.set(followKey(item.id), item as any),
    removeFollowUp: async (id: string) => {
      const found = (await kv.get(followKey(id))) !== undefined
      if (found) await kv.remove(followKey(id))
      return found
    },
    /** True while this process may poll. Keeps a second server on the same data from doing everything twice. */
    lease: async (owner: string, now: number, ttl: number) => {
      const key = `lease/${projectID}`
      const held = await kv.get(key)
      if (held && held.owner !== owner && held.until > now) return false
      await kv.set(key, { owner, until: now + ttl })
      return true
    },
    release: async (owner: string) => {
      const key = `lease/${projectID}`
      if ((await kv.get(key))?.owner === owner) await kv.remove(key)
    },
  }
}

export type Store = ReturnType<typeof makeStore>
