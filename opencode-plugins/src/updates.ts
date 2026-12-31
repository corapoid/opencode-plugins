import { lstat, mkdir, rm } from "node:fs/promises"
import { existsSync } from "node:fs"
import path from "node:path"
import { manifestOf } from "./inspect.ts"
import type { Memory } from "./manage.ts"
import { parseSource, type Source } from "./source.ts"
import { fetchInto, run, SILENT } from "./stage.ts"

export type Git = Extract<Source, { type: "git" }>
/** Where a plugin in the folder came from, and which commit that was. */
export interface Origin {
  readonly source: Git
  readonly commit?: string
}
/** What its repository had when it was last looked at. */
interface Latest {
  readonly commit: string
  readonly version: string
}
interface Checked {
  /** 0 when some didn't answer, so that they are asked again soon. */
  readonly at: number
  /** The plugins it is of. */
  readonly folders?: readonly string[]
  /** By the plugin's folder. */
  readonly latest: Record<string, Latest>
}

/** How long an answer holds, in milliseconds. */
const FRESH = 6 * 3_600_000

/** `1.10.0` is newer than `1.9.0`, and than `1.10.0-beta`. */
export function isNewer(next: string, now: string) {
  const parts = (version: string) => {
    const [, main, before = ""] = version.match(/^v?(\d+(?:\.\d+)*)(?:-([^+]*))?/) ?? []
    return main === undefined ? undefined : { main: main.split(".").map(Number), before }
  }
  const [a, b] = [parts(next), parts(now)]
  if (!a || !b) return false
  for (let at = 0; at < Math.max(a.main.length, b.main.length); at++) {
    const more = (a.main[at] ?? 0) - (b.main[at] ?? 0)
    if (more !== 0) return more > 0
  }
  if (!a.before || !b.before) return !a.before && Boolean(b.before)
  return a.before.localeCompare(b.before, "en", { numeric: true }) > 0
}

/** The repository a plugin in the folder came from: as it was added here, or as its `package.json` tells. */
export async function originOf(folder: string, memory: Memory): Promise<Origin | undefined> {
  // Someone works on it there.
  if (existsSync(path.join(folder, ".git")) || (await lstat(folder).catch(() => undefined))?.isDirectory() !== true) return
  const known = ((await memory.get("origins")) ?? {})[folder]
  if (known) return known
  const { repository } = manifestOf(folder)
  const address = typeof repository === "string" ? repository : repository?.url
  if (typeof address !== "string") return
  try {
    const source = parseSource(address)
    if (source.type !== "git") return
    const inside = typeof repository === "object" && typeof repository.directory === "string" ? repository.directory.replace(/^\.?\/+|\/+$/g, "") : ""
    if (inside.split("/").includes("..")) return
    return { source: inside ? { ...source, folder: inside } : source }
  } catch {
    return
  }
}

export async function remember(folder: string, origin: Origin | undefined, memory: Memory) {
  const { [folder]: _, ...rest } = (await memory.get("origins")) ?? {}
  await memory.set("origins", origin ? { ...rest, [folder]: origin } : rest)
}

/** The version to update to, or a commit where the plugin has no versions. Empty when there is none. */
export function newerOf(version: string, origin: Origin | undefined, latest: Latest | undefined) {
  if (!origin || !latest) return ""
  if (version && latest.version) return isNewer(latest.version, version) ? latest.version : ""
  return !latest.version && origin.commit && origin.commit !== latest.commit ? latest.commit.slice(0, 7) : ""
}

/** Asks the repositories of these plugins what they have now. One that doesn't answer keeps what it said last. */
export async function check(plugins: readonly string[], staging: string, force: boolean, memory: Memory) {
  const last: Checked = (await memory.get("checked")) ?? { at: 0, latest: {} }
  const known = plugins.every((folder) => last.folders?.includes(folder))
  if (!force && known && Date.now() - last.at < FRESH) return { unreachable: [] as string[] }
  const groups = new Map<string, { source: Git; folders: { path: string; at: string }[] }>()
  for (const folder of plugins) {
    const source = (await originOf(folder, memory))?.source
    if (!source) continue
    const key = `${source.url}#${source.ref ?? ""}`
    const group = groups.get(key) ?? { source, folders: [] }
    group.folders.push({ path: folder, at: source.folder ?? "" })
    groups.set(key, group)
  }
  const latest: Record<string, Latest> = Object.fromEntries(Object.entries(last.latest).filter(([folder]) => plugins.includes(folder)))
  const unreachable: string[] = []
  await Promise.all([...groups.values()].map(async ({ source, folders }) => {
    const commit = await tipOf(source)
    if (!commit) return void unreachable.push(source.url)
    if (folders.every((folder) => latest[folder.path]?.commit === commit)) return
    const place = path.join(staging, crypto.randomUUID())
    try {
      await mkdir(place, { recursive: true })
      const { folder: _, ...whole } = source
      const files = path.join(place, "files")
      await fetchInto(whole, files)
      for (const folder of folders) {
        const own = path.join(files, folder.at)
        const { version } = manifestOf(own)
        // It may have left the repository.
        if (existsSync(own)) latest[folder.path] = { commit, version: typeof version === "string" ? version : "" }
      }
    } catch {
      unreachable.push(source.url)
    } finally {
      await rm(place, { recursive: true, force: true })
    }
  }))
  await memory.set("checked", { at: unreachable.length > 0 ? 0 : Date.now(), folders: plugins, latest } satisfies Checked)
  return { unreachable }
}

/** The last commit of the branch or tag, without getting anything else. */
async function tipOf(source: Git) {
  const { code, output } = await run("git", [...SILENT.args, "ls-remote", "--", source.url, ...(source.ref ? [`refs/heads/${source.ref}`, `refs/tags/${source.ref}`, `refs/tags/${source.ref}^{}`] : ["HEAD"])], { env: SILENT.env, seconds: 30 })
  if (code !== 0) return ""
  const lines = output.split("\n").map((line) => line.match(/^([0-9a-f]{40,64})\t(.*)$/)).filter((line) => line !== null)
  return (lines.find((line) => line[2]!.endsWith("^{}")) ?? lines[0])?.[1] ?? ""
}
