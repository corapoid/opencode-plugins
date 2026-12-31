import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { Refusal } from "./refusal.ts"

export interface SkillInfo {
  readonly id: string
  readonly name: string
  readonly description: string
  /** Its folder, or its file, from the top. */
  readonly at: string
}

/** What a folder holds, read without running anything of it. */
export interface Found {
  readonly kind: "plugin" | "skills"
  /** From the top, where the plugin is. */
  readonly at: string
  readonly name: string
  readonly title: string
  readonly version: string
  readonly description: string
  readonly author: string
  readonly homepage: string
  readonly parts: readonly ("server" | "window" | "terminal")[]
  readonly skills: readonly SkillInfo[]
  readonly dependencies: readonly string[]
  /** Written for the plugin interface that OpenCode had before version 2. */
  readonly old: boolean
  /** What is there and not used: parts of plugins for other programs. */
  readonly unused: readonly string[]
}

const DEPTH = 4
const SKIPPED = new Set(["node_modules", "test", "tests", "examples", "fixtures", "dist"])
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "")

const read = (file: string) => {
  try {
    return readFileSync(file, "utf8")
  } catch {
    return ""
  }
}
export function manifestOf(folder: string): Record<string, any> {
  try {
    const found = JSON.parse(read(path.join(folder, "package.json")))
    return found && typeof found === "object" && !Array.isArray(found) ? found : {}
  } catch {
    return {}
  }
}

/** A top-level text of a `plugin.toml`. */
export const tomlText = (toml: string, key: string) => toml.split(/^\s*\[/m)[0]!.match(new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, "m"))?.[1] ?? ""

/** The file an export names, whatever the condition it is under. */
function exported(manifest: Record<string, any>, ...names: string[]): string {
  const { exports } = manifest
  const pick = (value: any): string => (typeof value === "string" ? value : value && typeof value === "object" ? pick(Object.values(value)[0]) : "")
  if (typeof exports === "string") return names.includes(".") ? exports : ""
  if (!exports || typeof exports !== "object") return ""
  if (names.includes(".") && !Object.keys(exports).some((key) => key.startsWith("."))) return pick(exports)
  return names.map((name) => pick(exports[name])).find(Boolean) ?? ""
}

const windowPart = (folder: string, manifest: Record<string, any>) => {
  const file = exported(manifest, "./gui-experimental")
  return [file, "plugin.toml", "gui-experimental.cjs", "gui-experimental.js"].filter(Boolean).find((name) => existsSync(path.join(folder, name))) ?? ""
}

/** A name to show for `opencode-agent-updates` or `@acme/opencode-plugin-notes`. */
export function titleOf(name: string) {
  const plain = name.replace(/^@[^/]+\//, "").replace(/^opencode[-_](plugin[-_])?|[-_](opencode|plugin)$/g, "").replace(/[-_.]+/g, " ").trim() || name
  return plain[0]!.toUpperCase() + plain.slice(1)
}

const personOf = (value: unknown) => text(typeof value === "object" && value ? (value as any).name : value).replace(/\s*[<(].*$/, "")

/** What a plugin's folder says of itself. */
export function aboutPlugin(folder: string) {
  const manifest = manifestOf(folder)
  const gui = windowPart(folder, manifest)
  const toml = gui.endsWith(".toml") ? read(path.join(folder, gui)) : ""
  const name = text(manifest.name) || path.basename(folder)
  const url = text(manifest.homepage) || text(manifest.repository?.url ?? manifest.repository)
  return {
    name,
    title: text(manifest.displayName) || titleOf(name),
    version: text(manifest.version) || tomlText(toml, "version"),
    description: text(manifest.description) || tomlText(toml, "description"),
    author: personOf(manifest.author),
    homepage: /^(git\+)?https:\/\//.test(url) ? url.replace(/^git\+/, "").replace(/\.git$/, "") : "",
    icon: iconOf(folder, manifest, gui),
    /** By language: `title` and `description`. */
    locales: localesOf(manifest.opencode?.locales),
  }
}

function localesOf(value: unknown) {
  if (!value || typeof value !== "object") return {}
  return Object.fromEntries(Object.entries(value).slice(0, 40).map(([language, words]: [string, any]) => [language, { title: text(words?.title), description: text(words?.description) }]))
}

/** Its own icon, as an SVG drawn in the color of text. */
function iconOf(folder: string, manifest: Record<string, any>, gui: string) {
  const own = path.dirname(path.join(folder, gui || "package.json"))
  const wanted = [text(manifest.opencode?.icon), "icon.svg", ...["plugin", "icon"].map((name) => path.relative(folder, path.join(own, "icons", `${name}.svg`)))].filter(Boolean)
  for (const name of wanted) {
    const file = path.resolve(folder, name)
    if (!file.startsWith(folder + path.sep) || !file.endsWith(".svg") || !existsSync(file) || statSync(file).size > 20_000) continue
    const svg = read(file)
    if (/<svg[\s>]/.test(svg) && !/<(script|image|foreignObject|use)\b|href=/i.test(svg)) return svg
  }
  return ""
}

function pluginIn(folder: string, at: string): Found | undefined {
  const manifest = manifestOf(folder)
  const all = { ...manifest.peerDependencies, ...manifest.devDependencies, ...manifest.dependencies }
  const gui = windowPart(folder, manifest)
  const main = [exported(manifest, "./server", "."), text(manifest.main), "server.ts", "server.js", "index.ts", "index.js", "index.mjs"].filter(Boolean).find((name) => existsSync(path.join(folder, name)))
  const terminal = exported(manifest, "./tui")
  // Any package has a main file. One for OpenCode says so somewhere.
  const code = main && existsSync(path.join(folder, main)) && statSync(path.join(folder, main)).isFile() ? read(path.join(folder, main)) : ""
  const uses = (name: string) => name in all || code.includes(name)
  const old = !uses("@opencode/plugin") && uses("@opencode-ai/plugin")
  const isOurs = uses("@opencode/plugin") || old || Boolean(exported(manifest, "./server")) || /opencode/i.test(`${manifest.name} ${main ?? ""} ${[manifest.keywords].flat().join(" ")}`)
  if (!gui && !(main && isOurs) && !(terminal && isOurs)) return
  const { icon: _, locales: __, ...about } = aboutPlugin(folder)
  return {
    kind: "plugin",
    at,
    ...about,
    parts: [main ? ("server" as const) : undefined, gui ? ("window" as const) : undefined, terminal ? ("terminal" as const) : undefined].filter((part) => part !== undefined),
    skills: [],
    // OpenCode gives a plugin its own packages.
    dependencies: Object.keys(manifest.dependencies ?? {}).filter((name) => !name.startsWith("@opencode/")),
    old,
    unused: [],
  }
}

/** The texts at the top of a Markdown file. Enough of YAML for a name and a description. */
export function frontmatter(source: string): Record<string, string> | undefined {
  const block = source.replace(/^\uFEFF/, "").match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1]
  if (block === undefined) return
  const found: Record<string, string> = {}
  const lines = block.split(/\r?\n/)
  for (let at = 0; at < lines.length; at++) {
    const [, key, value] = lines[at]!.match(/^([\w-]+):\s*(.*)$/) ?? []
    if (!key) continue
    const more: string[] = []
    while (/^\s+\S/.test(lines[at + 1] ?? "")) more.push(lines[++at]!.trim())
    found[key] = [/^[|>][+-]?$/.test(value!) ? "" : value!, ...more].filter(Boolean).join(" ").replace(/^(["'])(.*)\1$/, "$2")
  }
  return found
}

function skillsIn(root: string): SkillInfo[] {
  const found: SkillInfo[] = []
  const queue = [{ folder: root, depth: 0 }]
  for (const { folder, depth } of queue) {
    const source = read(path.join(folder, "SKILL.md"))
    const about = source ? frontmatter(source) : undefined
    if (source) {
      const id = folder === root ? about?.name || path.basename(root) : path.basename(folder)
      if (about) found.push({ id: id.replace(/[^\w.-]+/g, "-"), name: about.name || id, description: (about.description ?? "").slice(0, 600), at: path.relative(root, folder) })
      continue
    }
    if (depth >= DEPTH) continue
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      // Some repositories keep their skills in a hidden folder, such as `.claude/skills`.
      const isHidden = entry.name.startsWith(".") && ![".claude", ".agents", ".opencode"].includes(entry.name)
      if (entry.isDirectory() && !isHidden && !SKIPPED.has(entry.name)) queue.push({ folder: path.join(folder, entry.name), depth: depth + 1 })
    }
  }
  // The same skill may be there once for each program.
  return found.filter((item, at) => found.findIndex((other) => other.id === item.id) === at).sort((a, b) => a.id.localeCompare(b.id))
}

/** Plugins in the folders of a repository that holds several. */
function pluginsBelow(root: string) {
  const found: Found[] = []
  for (const parent of ["", "packages", "plugins", "apps"]) {
    const folder = path.join(root, parent)
    if (!existsSync(folder)) continue
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || SKIPPED.has(entry.name)) continue
      const at = path.join(parent, entry.name)
      const plugin = pluginIn(path.join(root, at), at)
      if (plugin) found.push(plugin)
    }
  }
  return found
}

export function inspect(root: string): Found {
  const plugin = pluginIn(root, "")
  if (plugin) return plugin
  const manifest = manifestOf(root)
  const isMeant = Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies, ...manifest.devDependencies }).some((name) => name === "@opencode/plugin" || name === "@opencode-ai/plugin")
  // Its code is made from sources when it is published.
  if (isMeant && (manifest.exports || manifest.main)) throw new Refusal("unbuilt", text(manifest.name))
  const skills = skillsIn(root)
  if (skills.length > 0) {
    // A plugin of Claude Code tells of itself in a file of its own.
    let own: Record<string, any> = {}
    try {
      own = JSON.parse(read(path.join(root, ".claude-plugin", "plugin.json"))) ?? {}
    } catch {}
    const name = text(own.name) || text(manifestOf(root).name) || path.basename(root)
    return {
      kind: "skills", at: "", name, title: skills.length === 1 ? skills[0]!.name : titleOf(name), version: text(own.version), skills, parts: [], dependencies: [], old: false,
      description: skills.length === 1 ? skills[0]!.description : text(own.description) || text(manifestOf(root).description),
      author: personOf(own.author), homepage: "",
      unused: ["commands", "agents", "hooks", ".mcp.json"].filter((item) => existsSync(path.join(root, item))),
    }
  }
  const below = pluginsBelow(root)
  if (below.length === 1) return below[0]!
  if (below.length > 1) throw new Refusal("many", below.map((item) => item.at).join(", "))
  throw new Refusal("nothing")
}
