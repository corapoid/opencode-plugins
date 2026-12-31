import { execFileSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

export const CONFIG = `{
  // Moje ustawienia
  "plugins": [{ "package": "PLUGIN" }], // zostaje
  "mcp": {
    "playwright": { "type": "local", "command": ["npx", "-y", "@playwright/mcp@latest", "--token=tajne"], "enabled": false },
    "docs": { "type": "remote", "url": "https://docs.example.com/mcp?key=tajne", "enabled": false }
  }
}
`
/** A plugin that adds a tool, so that it can be told whether it runs. */
export const pluginFiles = (name: string, version = "1.0.0", more = {}) => ({
  "package.json": JSON.stringify({ name, version, description: `Opis ${name}`, author: "Ada <ada@example.com>", type: "module", exports: { ".": "./index.js" }, keywords: ["opencode"], ...more }),
  "index.js": `export default { id: "${name.replace(/^@[^/]+\//, "")}", setup() {} }\n`,
})
export const skillFiles = (id: string) => ({ [`skills/${id}/SKILL.md`]: `---\nname: ${id}\ndescription: >\n  Robi ${id}\n  porządnie\n---\n\nTreść\n`, [`skills/${id}/scripts/a.sh`]: "echo\n" })

export function write(folder: string, files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(folder, name)), { recursive: true })
    writeFileSync(path.join(folder, name), text)
  }
  return folder
}

/** A real server with this plugin, and a git host of its own: `https://git.example.com/acme/<name>`. */
export async function makeWorld({ inFolder = false } = {}) {
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), "plugins-")))
  const at = (...parts: string[]) => path.join(base, ...parts)
  const environment: Record<string, string | undefined> = { ...process.env, HOME: base, GIT_CONFIG_GLOBAL: at(".gitconfig") }
  write(base, {
    ".gitconfig": `[user]\n name = T\n email = t@example.com\n[init]\n defaultBranch = main\n[protocol "file"]\n allow = always\n[url "file://${at("host")}/"]\n insteadOf = https://git.example.com/acme/\n`,
    ".config/opencode/opencode.jsonc": inFolder ? "{}\n" : CONFIG.replace("PLUGIN", path.resolve(import.meta.dir, "..")),
    "work/README.md": "x\n",
  })
  // As people have it who added it from its repository.
  if (inFolder) for (const part of ["package.json", "src", "gui"]) cpSync(path.resolve(import.meta.dir, "..", part), at(".config/opencode/plugins/opencode-plugins", part), { recursive: true })
  const repo = (name: string, files: Record<string, string>) => {
    const folder = write(at("host", `${name}.git`), files)
    const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, env: environment, stdio: "pipe" })
    try {
      git("rev-parse", "--git-dir")
    } catch {
      git("init", "-q")
    }
    git("add", "-A")
    git("commit", "--allow-empty", "-qm", "x")
    return `https://git.example.com/acme/${name}`
  }
  const port = 40_000 + Math.floor(Math.random() * 20_000)
  const password = crypto.randomUUID()
  const { XDG_CONFIG_HOME, XDG_DATA_HOME, XDG_STATE_HOME, XDG_CACHE_HOME, ...env } = environment
  const log = Bun.file(at("server.log"))
  const server = Bun.spawn([process.env.OPENCODE_BIN ?? "opencode", "serve", "--port", String(port), "--hostname", "127.0.0.1", "--print-logs"], {
    cwd: at("work"), stdout: log, stderr: log, env: { ...env, OPENCODE_SERVER_PASSWORD: password, OPENCODE_PASSWORD: password, OPENCODE_DISABLE_AUTOUPDATE: "1" },
  })
  const stop = async () => {
    // `opencode` may be a script that starts the server and doesn't take it along.
    Bun.spawnSync(["pkill", "-P", String(server.pid)])
    server.kill()
    await server.exited
    rmSync(base, { recursive: true, force: true })
  }
  const location = `location%5Bdirectory%5D=${encodeURIComponent(at("work"))}`
  const request = async (method: string, route: string, body?: unknown) => {
    const response = await fetch(`http://127.0.0.1:${port}${route}?${location}`, {
      method, headers: { "content-type": "application/json", authorization: `Basic ${btoa(`opencode:${password}`)}` }, ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const text = await response.text()
    return { ok: response.ok, status: response.status, json: text ? JSON.parse(text) : undefined }
  }
  const until = async <T>(what: string, check: () => Promise<T | undefined | false>) => {
    let last: unknown
    for (const end = Date.now() + 30_000; Date.now() < end; await Bun.sleep(100)) {
      const value = await check().catch((error) => void (last = error))
      if (value) return value as T
    }
    throw new Error(`Timed out: ${what} ${last ?? ""}\n${(await log.text()).slice(-1500)}`)
  }
  /** Calls the plugin. A refusal comes back as its code and detail. */
  const call = async (method: string, input: object = {}) => {
    const { ok, json } = await request("POST", `/api/rpc/opencode-plugins/${method}`, { input })
    if (ok) return json.output ?? json
    if (json?.data?.code) return { refused: json.data.code, detail: json.data.detail }
    throw new Error(JSON.stringify(json))
  }
  const running = async () => ((await request("GET", "/api/plugin")).json.data as any[]).filter((item) => item.source.type !== "builtin")
  await until("plugin", async () => (await call("list")).plugins)
  return { base, at, repo, request, until, call, running, stop }
}
