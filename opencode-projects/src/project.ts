import { existsSync, realpathSync, statSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"

/** A repository beside the project's own. One of `path` and `url` is there. */
export interface Repository {
  readonly name: string
  readonly path?: string
  /** The server keeps a copy of it, for reading only. */
  readonly url?: string
  readonly description?: string
}

export interface Project {
  readonly instructions: string
  readonly repositories: readonly Repository[]
}

export const EMPTY: Project = { instructions: "", repositories: [] }
export const LIMIT = { instructions: 40_000, description: 500, repositories: 30 }

/** Why something can't be done, as a code the interface has words for. */
export class Refusal extends Error {
  constructor(
    readonly code: "missing" | "not_folder" | "too_broad" | "own" | "known" | "credentials" | "address" | "unknown" | "too_long" | "too_many" | "unsupported" | "gone",
    message: string,
  ) {
    super(message)
  }
}

/**
 * Where a project is kept. The first is the same for all worktrees and clones of a repository, but another one once
 * the repository gets a remote. The second then still finds it.
 */
export function keysOf(location: { directory: string; project: { id: string; canonical: string } }) {
  const { id, canonical } = location.project
  const none = id === "global" || path.dirname(canonical) === canonical
  return none ? [`folder/${location.directory}`] : [`project/${id}`, `folder/${canonical}`]
}

const isUrl = (source: string) => /^(https?|ssh|git):\/\/|^[\w.-]+@[\w.-]+:/i.test(source)
const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep)

/** Whether a folder is the home folder or above it. */
const isBroad = (folder: string) => inside(realpathSync(homedir()), folder)

/** A repository's top folder, for a folder inside of it. */
function topOf(folder: string) {
  for (let at = folder; !isBroad(at) && path.dirname(at) !== at; at = path.dirname(at)) if (existsSync(path.join(at, ".git"))) return at
  return folder
}

/** What to add for a path or an address, which may be written as a person would. */
export function parseSource(source: string, from: string, own: readonly string[]): Pick<Repository, "path" | "url"> {
  const text = source.trim()
  if (isUrl(text)) {
    // It would be stored and shown to the model.
    if (/^https?:\/\/[^/]*@|^\w+:\/\/[^/@]*:[^/]*@/i.test(text)) throw new Refusal("credentials", "The address contains a user name or a token. Give it without them.")
    if (!/^(\w+:\/\/[^/]+\/|[^/:]+:)[^/]/.test(text)) throw new Refusal("address", `${text} is not the address of a repository.`)
    return { url: text.replace(/\/+$/, "") }
  }
  const absolute = path.resolve(from, text.replace(/^~(?=$|\/)/, homedir()))
  if (!text || !existsSync(absolute)) throw new Refusal("missing", `There is no folder ${absolute}.`)
  if (!statSync(absolute).isDirectory()) throw new Refusal("not_folder", `${absolute} is not a folder.`)
  const folder = topOf(realpathSync(absolute))
  if (isBroad(folder)) throw new Refusal("too_broad", `${folder} holds far more than a repository.`)
  if (own.some((item) => folder === item)) throw new Refusal("own", "This is the project's own repository.")
  return { path: folder }
}

/** A name that `@` in a prompt can take, and that no other repository here has. */
export function nameFor(source: Pick<Repository, "path" | "url">, taken: readonly string[]) {
  const last = (source.path ?? source.url!).split(/[\\/:]/).pop()!.replace(/\.git$/, "")
  const base = last.replace(/[\s`,]+/g, "-") || "repository"
  for (let count = 1; ; count++) {
    const name = count === 1 ? base : `${base}-${count}`
    if (!taken.includes(name)) return name
  }
}

export function add(project: Project, source: Pick<Repository, "path" | "url">, description: string | undefined, taken: readonly string[]) {
  const same = project.repositories.find((item) => item.path === source.path && item.url === source.url)
  if (same) throw new Refusal("known", `${same.name} is in the project already.`)
  if (project.repositories.length >= LIMIT.repositories) throw new Refusal("too_many", `A project has at most ${LIMIT.repositories} more repositories.`)
  const added: Repository = { name: nameFor(source, [...taken, ...project.repositories.map((item) => item.name)]), ...source, ...note(description) }
  return { added, project: { ...project, repositories: [...project.repositories, added] } }
}

/** One line, as it is part of a list. */
function note(description: string | undefined) {
  const text = description?.replace(/\s+/g, " ").trim()
  if (text && text.length > LIMIT.description) throw new Refusal("too_long", `A description has at most ${LIMIT.description} characters.`)
  return text ? { description: text } : {}
}

const named = (project: Project, name: string) => {
  const found = project.repositories.find((item) => item.name === name)
  if (!found) throw new Refusal("unknown", `The project has no repository ${name}. It has: ${project.repositories.map((item) => item.name).join(", ") || "none besides its own"}.`)
  return found
}

export function remove(project: Project, name: string): Project {
  const found = named(project, name)
  return { ...project, repositories: project.repositories.filter((item) => item !== found) }
}

export function describe(project: Project, name: string, description: string): Project {
  const found = named(project, name)
  const { description: _, ...rest } = found
  return { ...project, repositories: project.repositories.map((item) => (item === found ? { ...rest, ...note(description) } : item)) }
}

export function instruct(project: Project, instructions: string): Project {
  if (instructions.length > LIMIT.instructions) throw new Refusal("too_long", `Instructions have at most ${LIMIT.instructions} characters.`)
  return { ...project, instructions: instructions.trim() ? instructions : "" }
}

/** A repository with where it is now. `waiting` is a copy that isn't there yet. */
export interface Placed extends Repository {
  readonly folder: string
  readonly state: "ready" | "missing" | "waiting"
}

export function place(repository: Repository, copies: ReadonlyMap<string, string>): Placed {
  const folder = repository.path ?? copies.get(repository.name) ?? ""
  // Git writes the index of a copy last, once all files are there.
  const there = folder !== "" && existsSync(repository.path ? folder : path.join(folder, ".git", "index"))
  return { ...repository, folder, state: there ? "ready" : repository.path ? "missing" : "waiting" }
}

/** What each session of the project is told. Nothing for a project that is only its own repository. */
export function contextFor(own: string, project: Project, placed: readonly Placed[]) {
  const parts: string[] = []
  if (placed.length > 0) {
    const lines = placed.map((item) => {
      const about = item.description ? `: ${item.description}` : ""
      if (item.state === "missing") return `- ${item.name}${about}\n  The folder ${item.folder} is gone. Tell the user if you need it.`
      if (item.state === "waiting") return `- ${item.name}${about}\n  ${item.url}, not downloaded yet.`
      const rules = ["AGENTS.md", "CLAUDE.md"].find((file) => existsSync(path.join(item.folder, file)))
      const copy = item.url ? `\n  A copy of ${item.url} for reading only. Change nothing in it.` : ""
      return `- ${item.name}${about}\n  ${item.folder}${rules ? `\n  Its own rules are in ${path.join(item.folder, rules)}. Read them before you work there.` : ""}${copy}`
    })
    parts.push(
      [
        `This project has ${placed.length + 1} repositories. This session runs in ${own}, and these belong to the project too:`,
        ...lines,
        "Look in them when a task may concern them. Use absolute paths there, and `git -C <folder>` for their version control: each has its own history, branches and pull requests.",
      ].join("\n"),
    )
  }
  if (project.instructions) parts.push(`The user's instructions for the whole project:\n\n${project.instructions}`)
  return parts.length > 0 ? `<project>\n${parts.join("\n\n")}\n</project>` : undefined
}
