import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import type { Agent, Problem, Via } from "./rpc.ts"
import { find, run } from "./run.ts"

interface Known {
  readonly id: string
  readonly name: string
  readonly bin: string
  readonly npm?: string
  /** A repository on GitHub whose releases carry the version. */
  readonly github?: string
  /** Arguments of its own updater. */
  readonly own?: readonly string[]
}

export const KNOWN: readonly Known[] = [
  { id: "claude", name: "Claude Code", bin: "claude", npm: "@anthropic-ai/claude-code", own: ["update"] },
  { id: "codex", name: "Codex", bin: "codex", npm: "@openai/codex", own: ["update"] },
  { id: "opencode", name: "OpenCode CLI", bin: "opencode", npm: "@opencode/cli", own: ["upgrade"] },
  { id: "copilot", name: "GitHub Copilot CLI", bin: "copilot", npm: "@github/copilot", own: ["update"] },
  { id: "gemini", name: "Gemini CLI", bin: "gemini", npm: "@google/gemini-cli" },
  { id: "goose", name: "Goose", bin: "goose", github: "aaif-goose/goose", own: ["update"] },
  { id: "cursor", name: "Cursor Agent", bin: "cursor-agent", own: ["update"] },
  { id: "amp", name: "Amp", bin: "amp", npm: "@sourcegraph/amp", own: ["update"] },
  { id: "qwen", name: "Qwen Code", bin: "qwen", npm: "@qwen-code/qwen-code" },
  { id: "crush", name: "Crush", bin: "crush", npm: "@charmland/crush" },
]

export interface Options {
  /** For tests: takes the place of the npm registry and of GitHub. */
  readonly origin?: string
}

/** The first version number in a text. */
export const versionIn = (text: string) => text.match(/\d+\.\d+(?:\.\d+)*(?:-[\w.]+)?/)?.[0].replace(/\.$/, "")

/** Whether `latest` is above `current`. A version is above its own previews. */
export function isNewer(latest: string, current: string) {
  const [a, b] = [latest, current].map((text) => {
    const [numbers, preview] = text.split(/-(.*)/)
    return { numbers: numbers!.split(".").map(Number), preview }
  })
  for (let i = 0; i < Math.max(a!.numbers.length, b!.numbers.length); i++) {
    const difference = (a!.numbers[i] ?? 0) - (b!.numbers[i] ?? 0)
    if (difference) return difference > 0
  }
  return !a!.preview && Boolean(b!.preview)
}

export interface Origin {
  readonly via: Via
  /** The formula, cask or package. */
  readonly name?: string
  /** npm's own folder, where the package is installed. */
  readonly prefix?: string
}

/** What installed a program, by where its file is. */
export function originOf(real: string, npm?: string): Origin {
  const brew = real.match(/\/(Cellar|Caskroom)\/([^/]+)\//)
  if (brew) return { via: brew[1] === "Cellar" ? "brew" : "cask", name: brew[2]! }
  if (npm && real.includes(`/node_modules/${npm}/`)) {
    if (real.includes("/.bun/")) return { via: "bun", name: npm }
    if (/\/pnpm\//i.test(real)) return { via: "pnpm", name: npm }
    const prefix = real.split("/lib/node_modules/")[0]!
    if (prefix !== real) return { via: "npm", name: npm, prefix }
  }
  return { via: "own" }
}

/** The version in a folder's name: Homebrew and Claude Code name it so. */
export const versionOf = (real: string) => versionIn(real.match(/\/(?:Cellar|Caskroom)\/[^/]+\/([^/]+)/)?.[1] ?? real.match(/\/versions\/([^/]+)$/)?.[1] ?? "")

const BREW = { HOMEBREW_NO_AUTO_UPDATE: "1", HOMEBREW_NO_ENV_HINTS: "1" }

async function fetchJson(url: string): Promise<any> {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { accept: "application/json", "user-agent": "opencode-agent-updates" } })
  if (!response.ok) throw new Error(String(response.status))
  return response.json()
}

/** Claude Code follows the channel of its settings. */
function channelOf(id: string) {
  if (id !== "claude") return "latest"
  try {
    return JSON.parse(readFileSync(path.join(homedir(), ".claude/settings.json"), "utf8")).autoUpdatesChannel === "stable" ? "stable" : "latest"
  } catch {
    return "latest"
  }
}

async function published(known: Known, options: Options): Promise<string | undefined> {
  if (known.npm) {
    const tags = await fetchJson(`${options.origin ?? "https://registry.npmjs.org"}/-/package/${known.npm}/dist-tags`)
    return versionIn(String(tags[channelOf(known.id)] ?? tags.latest ?? ""))
  }
  if (known.github) return versionIn(String((await fetchJson(`${options.origin ?? "https://api.github.com"}/repos/${known.github}/releases/latest`)).tag_name ?? ""))
}

interface Step {
  readonly file: string
  readonly args: readonly string[]
}

interface Found {
  readonly agent: Agent
  readonly step?: Step
}

async function look(known: Known, options: Options): Promise<Found | undefined> {
  const found = find(known.bin)
  if (!found) return
  let origin = originOf(found.real, known.npm)
  // macOS looks a new program over before its first start, which takes some 20 seconds for a large one.
  const said = await run(found.file, ["--version"], 60)
  const version = versionIn(said.stdout) ?? versionIn(said.tail) ?? versionOf(found.real)
  let latest: string | undefined
  let problem: Problem | undefined
  let step: Step | undefined

  if (origin.via === "brew" || origin.via === "cask") {
    const brew = find("brew")?.file ?? "brew"
    const kind = origin.via === "brew" ? "--formula" : "--cask"
    const answer = await run(brew, ["info", "--json=v2", kind, origin.name!], 30, BREW)
    let info: any
    try {
      const parsed = JSON.parse(answer.stdout)
      info = parsed.formulae?.[0] ?? parsed.casks?.[0]
    } catch {
      // It says why in words, below.
    }
    if (info?.auto_updates && known.own) origin = { via: "own" }
    else if (info) {
      latest = versionIn(String(info.versions?.stable ?? info.version ?? ""))
      if (info.pinned) problem = "pinned"
      else step = { file: brew, args: ["upgrade", kind, origin.name!] }
    } else problem = /no available|no cask|not found/i.test(answer.tail) ? "gone" : "offline"
  } else if (origin.via !== "own") {
    const beside = origin.prefix ? path.join(origin.prefix, "bin/npm") : ""
    const file = existsSync(beside) ? beside : find(origin.via)?.file
    const target = `${origin.name}@latest`
    if (!file) problem = "no_updater"
    else step = { file, args: origin.via === "npm" ? ["install", "-g", "--prefix", origin.prefix!, target] : ["add", "-g", target] }
  }
  if (origin.via === "own") {
    if (known.own) step = { file: found.file, args: known.own }
    else problem = "no_updater"
  }
  if (!latest) {
    latest = await published(known, options).catch(() => {
      problem ??= "offline"
      return undefined
    })
  }
  if (!version) problem ??= "no_version"
  const command = step && [path.basename(step.file), ...step.args].join(" ")
  return {
    agent: {
      id: known.id, name: known.name, via: origin.via, newer: Boolean(version && latest && isNewer(latest, version)),
      ...(version ? { version } : {}), ...(latest ? { latest } : {}), ...(command ? { command } : {}), ...(problem ? { problem } : {}),
    },
    ...(step ? { step } : {}),
  }
}

const HOURS = 3_600_000

/** Looks for the agents and updates them, one after the other. */
export function makeAgents(options: Options) {
  let found = new Map<string, Found>()
  let at = 0
  let checked = 0
  let checking: Promise<void> | undefined
  const updates = new Map<string, Pick<Agent, "update" | "output">>()
  let queue = Promise.resolve()

  async function check() {
    // Homebrew knows of new versions only once it has fetched its lists. It does so at most every few minutes.
    const brew = find("brew")
    if (brew) await run(brew.file, ["update-if-needed"], 60, { HOMEBREW_NO_ENV_HINTS: "1" })
    const all = await Promise.all(KNOWN.map((known) => look(known, options)))
    found = new Map(all.flatMap((item) => (item ? [[item.agent.id, item] as const] : [])))
    at = checked = Date.now()
    // What went wrong may be over soon.
    if (all.some((item) => item?.agent.problem === "offline" || item?.agent.problem === "no_version")) at -= 6 * HOURS - 60_000
  }

  const busy = (id: string) => ["waiting", "running"].includes(updates.get(id)?.update ?? "")

  async function update(id: string) {
    const { step, agent } = found.get(id)!
    updates.set(id, { update: "running" })
    const { code, tail } = await run(step!.file, step!.args, 900, { HOMEBREW_NO_ENV_HINTS: "1" })
    const now = await look(KNOWN.find((known) => known.id === id)!, options)
    if (now) found.set(id, now)
    if (code !== 0) updates.set(id, { update: "failed", output: tail.slice(-600) })
    else updates.set(id, { update: now?.agent.version === agent.version ? "same" : "done" })
  }

  return {
    async list(fresh = false) {
      const age = Date.now() - at
      if (age > 6 * HOURS || (fresh && Date.now() - checked > 15_000)) await (checking ??= check().finally(() => (checking = undefined)))
      return { agents: [...found.values()].map(({ agent }): Agent => ({ ...agent, ...updates.get(agent.id) })), at: checked }
    },
    /** Starts updating those of `ids` that can be, and tells which. */
    update(ids: readonly string[]) {
      const started = [...new Set(ids)].filter((id) => found.get(id)?.step && !busy(id))
      for (const id of started) {
        updates.set(id, { update: "waiting" })
        queue = queue.then(() => update(id)).catch((error) => void updates.set(id, { update: "failed", output: String(error) }))
      }
      return started
    },
  }
}
