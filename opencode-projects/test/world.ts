import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { serveModel, type Action, type Turn } from "./fixtures/model.ts"

/** A real server with a scripted model, two repositories, a plain folder and sessions that made things. */
export async function makeWorld(more: { plugins?: object[]; env?: Record<string, string>; prepare?: (base: string) => void; steps?: Record<string, Action[]>; permissions?: unknown } = {}) {
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), "projects-")))
  const at = (...parts: string[]) => path.join(base, ...parts)
  const steps: Record<string, Action[]> = {
    LANDING: [
      { calls: [{ name: "write", args: { path: "docs/plan.md", content: "# Plan\n\n1. Szkic\n2. Strona\n" } }, { name: "write", args: { path: "public/index.html", content: "<!doctype html><title>Sklep</title><h1>Sklep</h1>\n" } }, { name: "write", args: { path: "src/cart.ts", content: "export const total = 0\n" } }] },
      { calls: [{ name: "shell", args: { command: "git add . && git commit -qm landing && echo 'gh pr create' >/dev/null && echo https://github.com/acme/shop/pull/12 # gh pr create", description: "PR" } }] },
      { text: "Strona startowa jest gotowa, a zmiany są w https://github.com/acme/shop/pull/12." },
    ],
    FIX: [{ calls: [{ name: "edit", args: { path: "README.md", oldString: "api", newString: "API sklepu" } }] }, { text: "Poprawione." }],
    SUB: [{ calls: [{ name: "write", args: { path: "note.md", content: "x\n" } }] }, { text: "ok" }],
    NOTES: [{ calls: [{ name: "write", args: { path: "lista.md", content: "- mleko\n" } }] }, { text: "Zapisane." }],
    ...more.steps,
  }
  const model = serveModel((turn: Turn) => {
    const key = Object.keys(steps).find((name) => turn.tools.length && turn.user.includes(name))
    return key ? (steps[key]![turn.results.length > 2 ? turn.results.length - 2 : turn.results.length ? (key === "LANDING" ? turn.results.length - 2 : turn.results.length) : 0] ?? { text: "ok" }) : { text: "ok" }
  })
  const env0 = { ...process.env, GIT_CONFIG_GLOBAL: at(".gitconfig") }
  for (const folder of [".config/opencode", "shop/src", "api", "notatki"]) mkdirSync(at(folder), { recursive: true })
  writeFileSync(at(".gitconfig"), "[user]\n name = T\n email = t@example.com\n[init]\n defaultBranch = main\n")
  for (const repo of ["shop", "api"]) {
    writeFileSync(at(repo, "README.md"), `${repo}\n`)
    for (const args of [["init", "-q"], ["add", "."], ["commit", "-qm", `first ${repo}`]]) execFileSync("git", args, { cwd: at(repo), env: env0 })
  }
  more.prepare?.(base)
  writeFileSync(at(".config/opencode/opencode.json"), JSON.stringify({
    model: "fake/fake", permissions: more.permissions ?? "allow",
    plugins: [{ package: path.resolve(import.meta.dir, "..") }, ...(more.plugins ?? [])],
    providers: { fake: { package: "@opencode/ai/providers/openai-compatible", name: "Fake", settings: { baseURL: model.url, apiKey: "x" }, models: { fake: { name: "Fake", limit: { context: 100_000, output: 8_000 } } } } },
  }))
  const port = 40_000 + Math.floor(Math.random() * 20_000)
  const password = crypto.randomUUID()
  const { XDG_CONFIG_HOME, XDG_DATA_HOME, XDG_STATE_HOME, XDG_CACHE_HOME, ...env } = process.env
  const log = Bun.file(at("server.log"))
  const server = Bun.spawn([process.env.OPENCODE_BIN ?? "opencode", "serve", "--port", String(port), "--hostname", "127.0.0.1", "--print-logs"], {
    cwd: at("shop"), stdout: log, stderr: log,
    env: { ...env, HOME: base, OPENCODE_SERVER_PASSWORD: password, OPENCODE_PASSWORD: password, OPENCODE_DISABLE_AUTOUPDATE: "1", ...(more.env ?? {}) },
  })
  const stop = async () => {
    // `opencode` may be a script that starts the server and doesn't take it along.
    Bun.spawnSync(["pkill", "-P", String(server.pid)])
    server.kill()
    await server.exited
    model.stop()
    rmSync(base, { recursive: true, force: true })
  }
  const request = async (method: string, route: string, body?: unknown) => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, {
      method, headers: { "content-type": "application/json", authorization: `Basic ${btoa(`opencode:${password}`)}` }, ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const text = await response.text()
    return { ok: response.ok, status: response.status, json: text ? JSON.parse(text) : undefined }
  }
  const until = async <T>(what: string, check: () => Promise<T | undefined | false>) => {
    let last: unknown
    for (const end = Date.now() + 40_000; Date.now() < end; await Bun.sleep(100)) {
      const value = await check().catch((error) => void (last = error))
      if (value) return value as T
    }
    throw new Error(`Timed out: ${what} ${last ?? ""}\n${(await log.text()).slice(-1500)}`)
  }
  await until("server", async () => (await request("GET", "/api/project")).ok)
  /** A session in a folder whose model has done what the text asks. */
  const session = async (folder: string, title: string, text: string) => {
    const { json } = await request("POST", "/api/session", { title, location: { directory: at(folder) } })
    const id = (json.data ?? json).id as string
    const sent = await request("POST", `/api/session/${id}/prompt`, { text })
    if (!sent.ok) throw new Error(JSON.stringify(sent.json))
    await until(title, async () => (await request("GET", `/api/session/${id}`)).json.data.outcome)
    return id
  }
  return { base, at, port, password, request, until, session, stop, model }
}
