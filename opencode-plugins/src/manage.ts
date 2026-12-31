import { existsSync } from "node:fs"
import { cp, mkdir, readdir, rename, rm, stat } from "node:fs/promises"
import path from "node:path"
import * as config from "./config.ts"
import { aboutPlugin, inspect, type Found, titleOf } from "./inspect.ts"
import { Refusal } from "./refusal.ts"
import { describe, parseSource, type Source } from "./source.ts"
import { fetchInto, run } from "./stage.ts"
import * as updates from "./updates.ts"

const { DATA, FOLDER } = config
const STAGING = path.join(DATA, "plugins-staging")
/** What is removed or replaced goes here, so that it can be brought back. */
export const REMOVED = path.join(DATA, "plugins-removed")
export const SKILLS = path.join(FOLDER, "skills")
export const OWN = "opencode-plugins"
const HOUR = 3_600_000

/** What was looked at and waits for the user's yes. Plain data, as it outlives a reload of this plugin. */
export interface Waiting {
  readonly source: Source
  readonly folder: string
  readonly found: Found
  readonly at: number
  readonly commit?: string
}

/** Remembers what the configuration can't tell. */
export interface Memory {
  get(key: string): Promise<any>
  set(key: string, value: any): Promise<unknown>
}
type About = ReturnType<typeof aboutPlugin>

async function folders(): Promise<{ path: string; about: About }[]> {
  const found = []
  for (const name of ["plugin", "plugins"]) {
    const parent = path.join(FOLDER, name)
    for (const entry of await readdir(parent).catch(() => [] as string[])) {
      const folder = path.join(parent, entry)
      if (entry.startsWith(".") || !(await stat(folder).catch(() => undefined))) continue
      const isFolder = (await stat(folder)).isDirectory()
      if (!isFolder && !/\.[jt]s$/.test(entry)) continue
      found.push({ path: folder, about: isFolder ? aboutPlugin(folder) : { name: entry, title: titleOf(entry.replace(/\.[jt]s$/, "")), version: "", description: "", author: "", homepage: "", icon: "", locales: {} } })
    }
  }
  return found
}

/** The folder that is open, as projects have a configuration of their own. */
export interface Place {
  readonly directory: string
  readonly project?: string
}
interface Entry {
  readonly file: string
  readonly spec: string
}

/** What each file that counts says of plugins, in order. One that can't be read says nothing, but for the user's own. */
async function configured(place: Place) {
  const { file: main } = await config.readConfig()
  const files = []
  for (const file of await config.filesFor(place.directory, place.project)) {
    const read = await config.readConfig(file).catch((error) => {
      if (file === main) throw error
    })
    if (read) files.push({ file, off: config.switchedOff(read.config), entries: config.pluginsIn(read.config).map((spec): Entry => ({ file, spec })) })
  }
  return files
}
const holds = (item: { entries: Entry[] }, target: string) => item.entries.some((entry) => config.leadsTo(entry.spec, entry.file) === target)

/** Everything the user has, on or off, with what each says of itself. */
export async function list(memory: Memory, place: Place) {
  const { config: current, file } = await config.readConfig()
  const files = await configured(place)
  const abouts = (await memory.get("abouts")) ?? {}
  const ids: Record<string, string> = (await memory.get("ids")) ?? {}
  const { latest = {} } = (await memory.get("checked")) ?? {}
  const local = await Promise.all((await folders()).map(async (item) => {
    const origin = await updates.originOf(item.path, memory)
    // OpenCode tells of new versions of packages only.
    return { target: item.path, type: "local", ...item.about, from: origin ? describe(origin.source) : "", latest: updates.newerOf(item.about.version, origin, latest[item.path]) }
  }))
  const targets = new Set(files.flatMap((item) => item.entries.map((entry) => config.leadsTo(entry.spec, entry.file))))
  const packages = [...targets].map((spec) => {
    const isPath = path.isAbsolute(spec)
    const own = isPath && existsSync(spec) ? aboutPlugin(spec) : abouts[spec]
    const name = own?.name ?? spec.replace(/^.*[/:]/, "").replace(/(?<=.)[@#].*$/, "").replace(/\.git$/, "")
    return { target: spec, type: isPath ? "path" : "package", title: titleOf(name), version: "", description: "", author: "", homepage: "", icon: "", locales: {}, ...own, name }
  })
  return {
    file,
    skillsFolder: SKILLS,
    plugins: [...local, ...packages].map((item) => {
      const last = files.findLastIndex((entry) => holds(entry, item.target))
      // Which of them is off is known by its id, which only a running plugin tells.
      const off = files.slice(Math.max(last, 0)).flatMap((entry) => entry.off).find((id) => ids[id] === item.target || (!ids[id] && id === item.name)) ?? ""
      return { ...item, off, files: files.filter((entry) => holds(entry, item.target)).map((entry) => ({ path: entry.file, shared: !config.isPersonal(entry.file) })) }
    }),
    skillsOff: config.skillsOff(current),
    connectors: config.connectorsIn(current).map(({ name, value, on }) => ({ name, on, type: value.type, where: whereOf(value) })),
  }
}

/** Where a connector runs, without anything that may be secret. */
export function whereOf(value: any): string {
  if (value.type === "remote") {
    try {
      return new URL(value.url).host
    } catch {
      return ""
    }
  }
  const [program = "", ...args] = [value.command].flat().map(String)
  const what = args.find((item) => /^@?[a-z][\w.-]*(\/[\w.-]+)?(@[\w.-]+)?$/i.test(item) && item.length < 60)
  return [path.basename(program), /^(npx|bunx|uvx|node|docker|pnpm|npm|deno|python3?)$/.test(path.basename(program)) ? what : ""].filter(Boolean).join(" ")
}

async function sweep(waiting: Map<string, Waiting>) {
  for (const [token, item] of waiting) if (Date.now() - item.at > HOUR) waiting.delete(token)
  for (const name of await readdir(STAGING).catch(() => [] as string[])) {
    const info = await stat(path.join(STAGING, name)).catch(() => undefined)
    if (info && Date.now() - info.mtimeMs > HOUR && !waiting.has(name)) await rm(path.join(STAGING, name), { recursive: true, force: true })
  }
}

/** Gets what a link or a path leads to and tells what it is. Nothing of it runs, and nothing is installed. */
export const look = (text: string, waiting: Map<string, Waiting>) => stage(parseSource(text), waiting)

async function stage(source: Source, waiting: Map<string, Waiting>) {
  await sweep(waiting)
  const token = crypto.randomUUID()
  const folder = path.join(STAGING, token)
  try {
    let commit = ""
    const top = await fetchInto(source, path.join(folder, "files"), (value) => (commit = value))
    const found = inspect(top)
    waiting.set(token, { source, folder: path.join(top, found.at), found, at: Date.now(), commit })
    const present = found.kind === "plugin" ? (await folders()).find((item) => item.about.name === found.name) : undefined
    return {
      ...found, token, from: describe(source), replaces: present ? present.about.version || "?" : "", updates: found.kind === "plugin" && (source.type === "git" || isPackage(source, found)),
      skills: await Promise.all(found.skills.map(async (item) => ({ ...item, taken: existsSync(path.join(SKILLS, item.id)) }))),
    }
  } catch (error) {
    await rm(folder, { recursive: true, force: true })
    throw error
  }
}

/** OpenCode itself installs whole repositories and npm packages, and then tells of new versions. */
const isPackage = (source: Source, found: Found) => found.kind === "plugin" && (source.type === "npm" || (source.type === "git" && !source.folder && found.at === "" && !found.name.includes(" ")))

export async function cancel(token: string, waiting: Map<string, Waiting>) {
  if (!waiting.delete(token)) return
  await rm(path.join(STAGING, token), { recursive: true, force: true })
}

export async function install(token: string, skills: readonly string[], waiting: Map<string, Waiting>, memory: Memory, place = "") {
  const item = waiting.get(token)
  if (!item || !existsSync(item.folder)) throw new Refusal("expired")
  const { source, found } = item
  if (found.kind === "skills") {
    for (const skill of found.skills.filter((entry) => skills.includes(entry.id))) {
      const target = path.join(SKILLS, skill.id)
      await retire(target)
      await mkdir(SKILLS, { recursive: true })
      await cp(path.join(item.folder, skill.at), target, { recursive: true, verbatimSymlinks: true })
    }
  } else {
    const { config: current } = await config.readConfig()
    const abouts: Record<string, About> = (await memory.get("abouts")) ?? {}
    const same = config.pluginsIn(current).filter((spec) => abouts[spec]?.name === found.name)
    const present = (await folders()).filter((entry) => entry.about.name === found.name)
    // One that is updated stays the way it was added.
    if (!place && isPackage(source, found)) {
      const { spec } = source as { spec: string }
      await memory.set("abouts", { ...abouts, [spec]: aboutPlugin(item.folder) })
      for (const other of same.filter((entry) => entry !== spec)) await config.editConfig(config.withoutPlugin(other, found.name))
      for (const entry of present) await retire(entry.path)
      await config.editConfig(config.withPlugin(spec))
    } else {
      const target = (place || present[0]?.path) ?? path.join(FOLDER, "plugins", found.name.replace(/^@[^/]+\//, "").replace(/[^\w.-]+/g, "-"))
      if (!present.length && existsSync(target)) throw new Refusal("taken", path.basename(target))
      if (found.dependencies.length > 0) await dependencies(item.folder)
      await retire(target)
      await mkdir(path.dirname(target), { recursive: true })
      await updates.remember(target, source.type === "git" ? { source: { ...source, folder: [source.folder, found.at].filter(Boolean).join("/") }, ...(item.commit ? { commit: item.commit } : {}) } : undefined, memory)
      await move(item.folder, target)
      for (const other of same) await config.editConfig(config.withoutPlugin(other, found.name))
    }
  }
  await cancel(token, waiting)
}

/** Asks the repositories of the plugins in the folder for newer versions, which `list` then tells of. */
export const check = async (force: boolean, memory: Memory) => updates.check((await folders()).map((item) => item.path), STAGING, force, memory)

/** Puts what the plugin's repository has now in its place. */
export async function update(target: string, waiting: Map<string, Waiting>, memory: Memory) {
  const present = (await folders()).find((item) => item.path === target)
  const origin = present && (await updates.originOf(target, memory))
  if (!origin) throw new Refusal("unknown", path.basename(target))
  const next = await stage(origin.source, waiting)
  if (next.kind !== "plugin" || next.name !== present.about.name) {
    await cancel(next.token, waiting)
    throw new Refusal("missing", `${next.from}: ${present.about.name}`)
  }
  await install(next.token, [], waiting, memory, target)
}

/** Gets the packages a plugin needs. None of them may run anything while it is installed. */
async function dependencies(folder: string) {
  const args = ["install", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund", "--legacy-peer-deps", "--package-lock=false"]
  let result = await run("npm", args, { cwd: folder, seconds: 180 })
  if (result.missing) result = await run("bun", ["install", "--production", "--ignore-scripts", "--no-save"], { cwd: folder, seconds: 180 })
  if (result.missing) throw new Refusal("no_npm")
  if (result.late) throw new Refusal("timeout")
  if (result.code !== 0) throw new Refusal("dependencies", result.output.trim().split("\n").pop()?.slice(0, 200))
}

async function move(from: string, to: string) {
  await rename(from, to).catch(async (error) => {
    if (error?.code !== "EXDEV") throw error
    await cp(from, to, { recursive: true, verbatimSymlinks: true })
    await rm(from, { recursive: true, force: true })
  })
}

/** Takes a folder out of use without deleting it. */
async function retire(folder: string) {
  if (!existsSync(folder)) return
  await mkdir(REMOVED, { recursive: true })
  const base = path.join(REMOVED, `${path.basename(folder)}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}`)
  let target = base
  for (let count = 2; existsSync(target); count++) target = `${base}-${count}`
  await move(folder, target)
}

export async function remove(kind: string, id: string, target: string, memory: Memory, place: Place) {
  if (id === OWN) throw new Refusal("unknown", id)
  if (kind === "skill") {
    // Only those in the folder OpenCode keeps for the user's own.
    const folder = path.resolve(path.dirname(target))
    if (path.dirname(folder) !== path.resolve(SKILLS) || path.basename(target) !== "SKILL.md") throw new Refusal("unknown", id)
    await retire(folder)
    return config.editConfig(config.switchSkill(id, true))
  }
  const files = await configured(place)
  if (files.some((item) => holds(item, target))) {
    const { [target]: _, ...rest } = (await memory.get("abouts")) ?? {}
    for (const { file, off, entries } of files) {
      const specs = entries.filter((entry) => config.leadsTo(entry.spec, file) === target).map((entry) => entry.spec)
      for (const spec of specs.length || !off.includes(id) ? specs : [target]) await config.editConfig(config.withoutPlugin(spec, id), file)
    }
    return void (await memory.set("abouts", rest))
  }
  if (!(await folders()).some((item) => item.path === target)) throw new Refusal("unknown", id)
  await updates.remember(target, undefined, memory)
  await retire(target)
  await config.editConfig(config.switchPlugin(id, true))
}

export async function toggle(kind: string, id: string, target: string, on: boolean, memory: Memory, place: Place) {
  if (kind === "connector") return config.editConfig(config.switchConnector(id, on))
  if (kind === "skill") return config.editConfig(config.switchSkill(id, on))
  if (id === OWN || !id) throw new Refusal("unknown", id)
  if (target) await memory.set("ids", { ...(await memory.get("ids")), [id]: target })
  const files = await configured(place)
  const holder = files.findLast((item) => holds(item, target)) ?? files[0]!
  // The last file that adds it has to switch it off. Any may have switched it off before.
  for (const { file, off } of files) if (off.includes(id)) await config.editConfig(config.switchPlugin(id, true), file)
  if (!on) await config.editConfig(config.switchPlugin(id, false), holder.file)
}

