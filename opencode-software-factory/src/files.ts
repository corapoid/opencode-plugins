import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises"
import { join, dirname } from "node:path"
import { createHash, randomUUID } from "node:crypto"

export const roles = {
  griller: "Clarify the goal one question at a time. Suggest an answer and record agreed constraints.",
  "spec-writer": "Turn agreed requirements into a specification with acceptance tests and open questions.",
  "ticket-cutter": "Split the specification into vertical tickets with dependencies. Ask before publishing to GitHub.",
  planner: "Order ready-for-agent tickets by dependency. Report blockers. Do not edit files.",
  builder: "Implement one ticket in a dedicated worktree. Test first, implement, refactor and run project checks.",
  reviewer: "Review the diff against acceptance criteria and project standards. Report regressions and missing tests.",
  merger: "Verify CI and review status. Request explicit approval before merging or closing issues.",
  retro: "Review the run and suggest a regression test or process change for each repeated failure.",
}
const roots = [".agents", ".opencode", ".claude"]
const agent = /^\.(opencode|claude)\/agents\/([\w-]+)\.md$/
const skill = /^\.(agents|opencode|claude)\/skills\/[\w.-]+\/SKILL\.md$/
const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT"

async function checked(root: string, path: string) {
  let file = root
  for (const part of path.split("/")) {
    if (!part || part === "." || part === "..") throw Error("Invalid path")
    file = join(file, part)
    const stat = await lstat(file).catch((e) => {
      if (!missing(e)) throw e
    })
    if (stat?.isSymbolicLink()) throw Error("Symbolic link")
  }
  return file
}

export async function catalog(root: string) {
  const skills: string[] = []
  for (const base of roots) {
    const dir = `${base}/skills`
    const folder = await checked(root, dir).catch(() => null)
    if (!folder) continue
    const entries = await readdir(folder, { withFileTypes: true }).catch((e) => {
      if (!missing(e)) throw e
      return []
    })
    for (const item of entries) {
      const path = `${dir}/${item.name}/SKILL.md`
      if (item.isDirectory() && skill.test(path) && (await lstat(join(root, path)).catch(() => null))?.isFile())
        skills.push(path)
    }
  }
  return { agents: Object.keys(roles), skills: skills.sort() }
}

const groups: [string, RegExp][] = [
  ["Planning", /grill|to-spec|to-tickets|questionnaire|triage|planning|brainstorm|product/],
  ["Design & code", /architect|design|modeling|prototype|implement|refactor|migrate|modules|frontend|backend/],
  ["Review & testing", /review|test|tdd|diagnos|debug|retro|audit|security|guardrail|^pr$/],
  ["Writing & docs", /writ|docs|documentation|copyedit/],
  ["Research & learning", /research|learn|teach|exercise|ask-matt|wait-what|wayfinder/],
  ["Workflow", /handoff|loop|factory|wizard|setup|deploy|^ea$|automation/],
]

function description(header: string) {
  const field = header.replace(/\r/g, "").match(/^description:[ \t]*([^\n]*)(\n(?:[ \t]+[^\n]*\n)*)/m)
  if (!field) return ""
  let value = field[1]!.trim()
  if (!value || /^[>|][+-]?$/.test(value)) value = field[2]!.trim()
  if (value.startsWith('"')) {
    try {
      value = JSON.parse(value)
    } catch {
      value = value.replace(/^"|"$/g, "")
    }
  } else if (value.startsWith("'")) value = value.slice(1, -1).replace(/''/g, "'")
  return value.replace(/\s+/g, " ").trim().slice(0, 320)
}

export async function library(root: string) {
  const { skills } = await catalog(root)
  const cards = []
  for (let i = 0; i < skills.length; i += 12) {
    cards.push(
      ...(await Promise.all(
        skills.slice(i, i + 12).map(async (path) => {
          const name = path.split("/")[2]!
          const category = groups.find(([, pattern]) => pattern.test(name.toLowerCase()))?.[0] ?? "Other"
          const header = await document(root, path).then(
            (d) => d.header,
            () => "",
          )
          return { path, name, category, description: description(header) }
        }),
      )),
    )
  }
  return cards
}

export async function document(root: string, path: string) {
  const match = agent.exec(path)
  const id = match?.[2] as keyof typeof roles
  if (!(match && Object.hasOwn(roles, id)) && !skill.test(path)) throw Error("Unknown document")
  const file = await checked(root, path)
  const stat = await lstat(file).catch((e) => {
    if (!missing(e)) throw e
  })
  if (!stat) {
    if (!match) throw Error("Missing skill")
    const fields =
      match[1] === "claude" ? `name: ${id}\nmodel: inherit` : "mode: all\nmodel: opencode/muse-ember-1.1-free"
    return { path, version: "", header: `---\ndescription: Factory ${id}\n${fields}\n---\n`, body: roles[id] }
  }
  if (!stat.isFile() || stat.size > 512000) throw Error("Unsupported file")
  const text = await readFile(file, "utf8")
  const header = text.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)?.[0]
  if (!header || !header.endsWith("\n")) throw Error("Missing YAML header")
  return { path, version: createHash("sha256").update(text).digest("hex"), header, body: text.slice(header.length) }
}

const writing = new Set<string>()
export async function save(
  root: string,
  path: string,
  version: string,
  body: string,
  settings?: { model?: string; steps?: string },
) {
  if (!body.trim()) throw Error("Empty text")
  const file = join(root, path)
  if (writing.has(file)) throw Error("Save in progress")
  writing.add(file)
  try {
    const previous = await document(root, path)
    if (previous.version !== version) throw Error("File changed. Reopen before editing.")
    let header = previous.header
    if (agent.test(path)) {
      for (const key of ["model", "steps"] as const) {
        const value = settings?.[key]
        if (value === undefined || (key === "steps" && path.startsWith(".claude"))) continue
        const line = new RegExp(`^${key}:([^\\r\\n]*)\\r?\\n`, "m")
        const old = header.match(line)
        if ((old?.[1]?.trim() ?? "") === value) continue
        if (old && !/^[\w./:-]+$/.test(old[1]!.trim())) throw Error(`Edit complex ${key} in the file`)
        if (value && (key === "steps" ? !/^[1-9]\d{0,2}$/.test(value) : !/^[\w][\w./:-]{0,149}$/.test(value)))
          throw Error(`Invalid ${key}`)
        const newline = header.includes("\r\n") ? "\r\n" : "\n"
        const replacement = value ? `${key}: ${value}${newline}` : ""
        header = old ? header.replace(line, replacement) : header.replace(/^---\r?\n/, `---${newline}${replacement}`)
      }
    }
    const text = header + body
    if (Buffer.byteLength(text) > 512000) throw Error("File too large")
    await mkdir(dirname(file), { recursive: true })
    const tmp = `${file}.${randomUUID()}`
    try {
      await writeFile(tmp, text, { flag: "wx", mode: 0o600 })
      await rename(tmp, file)
    } finally {
      await rm(tmp, { force: true })
    }
    return await document(root, path)
  } finally {
    writing.delete(file)
  }
}
