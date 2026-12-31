import { homedir } from "node:os"
import path from "node:path"
import { Refusal } from "./refusal.ts"

/** Where a plugin comes from. `spec` is what opencode itself installs and updates it by. */
export type Source =
  | { readonly type: "git"; readonly url: string; readonly ref?: string; readonly folder?: string; readonly spec: string }
  | { readonly type: "npm"; readonly spec: string }
  | { readonly type: "archive"; readonly url: string }
  | { readonly type: "path"; readonly path: string }

const ARCHIVE = /\.(zip|tgz|tar\.gz|tar)$/i
const PACKAGE = /^(@[a-z0-9~][a-z0-9._~-]*\/)?[a-z0-9~][a-z0-9._~-]*(@[\w.^~<>=*-]+)?$/i
const SHORT = /^(github:|gitlab:|bitbucket:)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:#([\w./-]+))?$/
const HOSTS: Record<string, string> = { "github.com": "github", "gitlab.com": "gitlab", "bitbucket.org": "bitbucket" }

/** Reads what a person pastes: a repository's page, a folder in it, a git address, an npm package or a path. */
export function parseSource(input: string): Source {
  const text = input.trim().replace(/^(git clone|npm i(nstall)?|opencode plugin add)\s+/, "").replace(/^["']|["']$/g, "")
  if (!text) throw new Refusal("address")
  if (/^(~|\.{1,2})?\//.test(text) || text === "~") return { type: "path", path: path.resolve(text.replace(/^~/, homedir())) }
  const scp = text.match(/^(?:git@|ssh:\/\/git@)([\w.-]+)[:/]([^#]+?)(?:#([\w./-]+))?$/)
  if (scp) return git(`ssh://git@${scp[1]}/${scp[2]!.replace(/^\/+/, "")}`, scp[3])
  if (/^(git\+)?https?:\/\//i.test(text)) return page(new URL(text.replace(/^git\+/, "")))
  if (/^\w+:\/\//.test(text)) throw new Refusal("address")
  if (text.startsWith("npm:")) return npm(text.slice(4))
  const short = !text.startsWith("@") && text.match(SHORT)
  if (short) {
    const host = Object.keys(HOSTS).find((item) => HOSTS[item] === (short[1] ?? "github:").slice(0, -1))!
    return git(`https://${host}/${short[2]}/${short[3]}`, short[4])
  }
  return npm(text)
}

function npm(spec: string): Source {
  if (!PACKAGE.test(spec)) throw new Refusal("address")
  return { type: "npm", spec }
}

function page(url: URL): Source {
  // It would be stored in the configuration.
  if (url.username || url.password || /(^|[?&])(token|access_token|private_token)=/i.test(url.search)) throw new Refusal("credentials")
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent)
  if (/(^|\.)npmjs\.com$/.test(url.hostname) && parts[0] === "package") return npm(parts.slice(1, parts[1]?.startsWith("@") ? 3 : 2).join("/"))
  if (ARCHIVE.test(url.pathname)) return { type: "archive", url: url.href }
  if (parts.length < 2) throw new Refusal("address")
  // `/tree/<branch>/<folder>` on GitHub, `/-/tree/…` on GitLab, `/src/…` on Bitbucket. A branch with a slash in its
  // name can't be told from a folder.
  const at = parts.findIndex((part, index) => index >= 2 && (part === "tree" || part === "blob" || part === "src"))
  const repo = (at < 0 ? parts : parts.slice(0, parts[at - 1] === "-" ? at - 1 : at)).filter((part) => part !== "-")
  const known = HOSTS[url.hostname]
  const base = `${url.protocol}//${url.host}/${(known === "github" || known === "bitbucket" ? repo.slice(0, 2) : repo).join("/")}`
  const inside = at < 0 ? [] : parts.slice(at + 2)
  // A link to a file means its folder.
  if (inside.length > 0 && parts[at] === "blob") inside.pop()
  return git(base, (at < 0 ? undefined : parts[at + 1]) || url.hash.slice(1) || undefined, inside.join("/"))
}

function git(address: string, ref?: string, folder?: string): Source {
  const url = address.replace(/\/+$/, "").replace(/\.git$/, "")
  if (ref?.startsWith("-") || folder?.split("/").includes("..")) throw new Refusal("address")
  const { hostname, pathname } = new URL(url)
  const known = url.startsWith("https:") ? HOSTS[hostname] : undefined
  const spec = `${known ? `${known}:${pathname.slice(1)}` : `git+${url}.git`}${ref ? `#${ref}` : ""}`
  return { type: "git", url: `${url}.git`, spec, ...(ref ? { ref } : {}), ...(folder ? { folder } : {}) }
}

/** As a person would write it. */
export function describe(source: Source) {
  if (source.type === "npm") return `npm: ${source.spec}`
  if (source.type === "path") return source.path.replace(homedir(), "~")
  if (source.type === "archive") return source.url.replace(/^https?:\/\//, "").replace(/[?#].*$/, "")
  return `${source.url.replace(/^(https?|ssh):\/\/(git@)?/, "").replace(/\.git$/, "")}${source.folder ? `/${source.folder}` : ""}${source.ref ? ` (${source.ref})` : ""}`
}
