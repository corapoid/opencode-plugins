import { existsSync } from "node:fs"
import { readFile, realpath, rename, stat, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { Refusal } from "./refusal.ts"
import { applyEdits, modify, parse } from "./vendor/jsonc-parser.js"

const { env } = process
export const FOLDER = env.OPENCODE_CONFIG_DIR || path.join(env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "opencode")
export const DATA = path.join(env.XDG_DATA_HOME || path.join(homedir(), ".local", "share"), "opencode")

const fileOf = (folder: string) => ["opencode.jsonc", "opencode.json"].map((name) => path.join(folder, name)).find(existsSync) ?? path.join(folder, "opencode.json")

export type Config = Record<string, any>

/** @param at The file, or its folder. */
export async function readConfig(at = FOLDER): Promise<{ file: string; text: string; config: Config }> {
  const file = /\.jsonc?$/.test(at) ? at : fileOf(at)
  const text = existsSync(file) ? await readFile(file, "utf8") : "{}\n"
  const errors: unknown[] = []
  const config = parse(text, errors, { allowTrailingComma: true })
  // Writing to a file that can't be read could lose what the user has in it.
  if (errors.length > 0 || !config || typeof config !== "object" || Array.isArray(config)) throw new Refusal("config", file)
  return { file, text, config }
}

/** Changes single places and leaves the rest of the file as the user wrote it, with its comments. */
export async function editConfig(change: (config: Config) => { path: (string | number)[]; value: unknown }[], at = FOLDER) {
  const { file, text, config } = await readConfig(at)
  let next = text
  for (const { path: at, value } of change(config)) next = applyEdits(next, modify(next, at, value, { formattingOptions: { tabSize: 2, insertSpaces: true } }))
  if (next === text) return
  // The user may keep the file elsewhere, with a link to it.
  const target = existsSync(file) ? await realpath(file) : file
  const mode = existsSync(target) ? (await stat(target)).mode & 0o777 : 0o600
  const temporary = `${target}.${process.pid}.tmp`
  await writeFile(temporary, next, { mode })
  await rename(temporary, target)
}

const list = (value: unknown): any[] => (Array.isArray(value) ? value : [])
const targetOf = (entry: any): string => (typeof entry === "string" ? entry : typeof entry?.package === "string" ? entry.package : "")

/** Older files have them in `plugin`, which OpenCode reads first, with the options as the second of a pair. */
const entriesOf = (config: Config) => [...list(config.plugin).map((item) => (Array.isArray(item) ? { package: item[0] } : item)), ...list(config.plugins)]
export const pluginsIn = (config: Config) => entriesOf(config).map(targetOf).filter((item) => item && !item.startsWith("-"))
export const switchedOff = (config: Config) => list(config.plugins).flatMap((item) => (typeof item === "string" && item.startsWith("-") ? [item.slice(1)] : []))

const setList = (key: string, before: unknown, next: unknown[]) => {
  // Something else is there, which a list would overwrite.
  if (before !== undefined && !Array.isArray(before)) throw new Refusal("config", key)
  return JSON.stringify(list(before)) === JSON.stringify(next) ? [] : [{ path: [key], value: next.length > 0 ? next : undefined }]
}

export const withPlugin = (spec: string) => (config: Config) => setList("plugins", config.plugins, pluginsIn(config).includes(spec) ? list(config.plugins) : [...list(config.plugins), spec])
export const withoutPlugin = (spec: string, id: string) => (config: Config) => [
  ...setList("plugins", config.plugins, list(config.plugins).filter((item) => targetOf(item) !== spec && item !== `-${id}`)),
  ...setList("plugin", config.plugin, list(config.plugin).filter((item) => targetOf(Array.isArray(item) ? { package: item[0] } : item) !== spec)),
]
/** Switches come last, as OpenCode applies them in order. */
export const switchPlugin = (id: string, on: boolean) => (config: Config) => {
  const rest = list(config.plugins).filter((item) => item !== `-${id}`)
  return setList("plugins", config.plugins, on ? rest : [...rest, `-${id}`])
}

/** What a plugin in a file leads to, as OpenCode tells it of one that runs. */
export function leadsTo(spec: string, file: string): string {
  if (spec.startsWith("file://")) return fileURLToPath(spec)
  if (/^\.\.?\//.test(spec)) return path.resolve(path.dirname(file), spec)
  return spec.startsWith("~/") ? path.join(homedir(), spec.slice(2)) : spec
}

/** One that is the user's alone, unlike a project's, which others may share. */
export const isPersonal = (file: string) => [FOLDER, homedir(), path.join(homedir(), ".opencode")].includes(path.dirname(file))

/**
 * The files that count in a folder, in the order OpenCode applies them. What a later one adds, an earlier one can't
 * switch off: first the user's, then those in the folders from the top down, then those in their `.opencode`.
 */
export async function filesFor(directory: string, project = ""): Promise<string[]> {
  const folders: string[] = []
  for (let at = path.resolve(directory); ; at = path.dirname(at)) {
    folders.unshift(at)
    if (path.dirname(at) === at) break
  }
  const { file: main } = await readConfig()
  const own = await realpath(FOLDER).catch(() => FOLDER)
  const isOwn = (await realpath(directory).catch(() => directory)) === own
  const found = [main]
  for (const folder of [...(isOwn ? [own] : folders), ...(isOwn ? [own] : folders).map((item) => path.join(item, ".opencode")), ...(project ? [path.join(FOLDER, "project", project)] : [])])
    for (const name of ["opencode.json", "opencode.jsonc"]) {
      const file = path.join(folder, name)
      if (existsSync(file) && path.dirname(await realpath(file)) !== own) found.push(file)
    }
  return found
}

const isSkillRule = (rule: any, id: string) => rule?.action === "skill" && rule.resource === id && rule.effect === "deny"
export const skillsOff = (config: Config): string[] => list(config.permissions).filter((rule) => rule?.action === "skill" && rule.effect === "deny" && !String(rule.resource).includes("*")).map((rule) => rule.resource)
export const switchSkill = (id: string, on: boolean) => (config: Config) => {
  const rest = list(config.permissions).filter((rule) => !isSkillRule(rule, id))
  return setList("permissions", config.permissions, on ? rest : [...rest, { action: "skill", resource: id, effect: "deny" }])
}

/** Connectors are written in two ways: by name right in `mcp`, or in its `servers`. */
export const connectorsIn = (config: Config) => {
  const mcp = config.mcp && typeof config.mcp === "object" ? config.mcp : {}
  const native = mcp.servers && typeof mcp.servers === "object" && !mcp.servers.type ? mcp.servers : {}
  const isServer = (value: any) => value && typeof value === "object" && (value.type === "local" || value.type === "remote")
  return [
    ...Object.entries<any>(mcp).filter(([, value]) => isServer(value)).map(([name, value]) => ({ name, value, path: ["mcp", name, "enabled"], on: value.enabled !== false, isNative: false })),
    ...Object.entries<any>(native).filter(([, value]) => isServer(value)).map(([name, value]) => ({ name, value, path: ["mcp", "servers", name, "disabled"], on: value.disabled !== true, isNative: true })),
  ]
}
export const switchConnector = (name: string, on: boolean) => (config: Config) => {
  const found = connectorsIn(config).find((item) => item.name === name)
  if (!found) throw new Refusal("unknown", name)
  return [{ path: found.path, value: found.isNative ? (on ? undefined : true) : on }]
}
