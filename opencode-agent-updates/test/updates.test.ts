import { afterAll, expect, test } from "bun:test"
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { isNewer, originOf, versionIn, versionOf } from "../src/agents.ts"

const read = (file: string) => readFileSync(path.join(import.meta.dir, "..", file), "utf8")

test("both languages have every message the interface asks for", () => {
  const [en, pl] = ["en", "pl"].map((lang) => JSON.parse(read(`gui/locales/${lang}.json`)))
  expect(Object.keys(pl)).toEqual(Object.keys(en))
  const holes = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort()
  for (const key of Object.keys(en)) expect([key, holes(pl[key])]).toEqual([key, holes(en[key])])
  for (const [, key] of read("gui/init.js").matchAll(/"((?:action|toast|item|load|confirm|state|version)\.[\w.]+|loading|none|checked)"/g)) expect([key, key! in en]).toEqual([key, true])
  const names = (type: string) => [...read("src/rpc.ts").split(`type ${type} =`)[1]!.split("\n")[0]!.matchAll(/"(\w+)"/g)].map((match) => match[1])
  for (const via of names("Via")) expect([via, `via.${via}` in en]).toEqual([via, true])
  for (const problem of names("Problem")) expect([problem, `problem.${problem}` in en]).toEqual([problem, true])
})

test("reads and compares versions", () => {
  expect(["2.1.355 (Claude Code)", "codex-cli 0.180.0", "opencode v2.6.7", " 1.21.1", "GitHub Copilot CLI 1.0.94.\nRun", "none"].map(versionIn)).toEqual(["2.1.355", "0.180.0", "2.6.7", "1.21.1", "1.0.94", undefined])
  expect(isNewer("1.10.0", "1.9.9")).toBe(true)
  expect(isNewer("1.9", "1.9.0")).toBe(false)
  expect(isNewer("1.0.0", "1.0.0-beta.2")).toBe(true)
  expect(isNewer("0.9.0", "1.0.0")).toBe(false)
})

test("reads the version from the folder when the program doesn't tell it", () => {
  expect(versionOf("/opt/homebrew/Caskroom/codex/0.180.0/bin/codex")).toBe("0.180.0")
  expect(versionOf("/opt/homebrew/Cellar/opencode-v2/2.6.7/bin/opencode")).toBe("2.6.7")
  expect(versionOf("/u/.local/share/claude/versions/2.1.355")).toBe("2.1.355")
  expect(versionOf("/u/.nvm/versions/node/v24.1.0/bin/goose")).toBeUndefined()
})

test("knows what installed an agent from where it is", () => {
  const codex = "@openai/codex"
  expect(originOf("/opt/homebrew/Cellar/opencode-v2/2.6.7/bin/opencode")).toEqual({ via: "brew", name: "opencode-v2" })
  expect(originOf("/opt/homebrew/Caskroom/codex/0.180.0/bin/codex", codex)).toEqual({ via: "cask", name: "codex" })
  expect(originOf("/u/.nvm/versions/node/v24/lib/node_modules/@openai/codex/bin/codex.js", codex)).toEqual({ via: "npm", name: codex, prefix: "/u/.nvm/versions/node/v24" })
  expect(originOf("/u/.bun/install/global/node_modules/@openai/codex/bin/codex.js", codex)).toEqual({ via: "bun", name: codex })
  expect(originOf("/u/Library/pnpm/global/5/node_modules/@openai/codex/bin/codex.js", codex)).toEqual({ via: "pnpm", name: codex })
  // A package of another name is not ours to update.
  expect(originOf("/u/lib/node_modules/other/bin/codex.js", codex)).toEqual({ via: "own" })
  expect(originOf("/u/.local/share/claude/versions/2.1.355")).toEqual({ via: "own" })
})

const base = realpathSync(mkdtempSync(path.join(tmpdir(), "agent-updates-")))
const bin = path.join(base, "bin")
const log = path.join(base, "ran.log")
const at = (name: string) => path.join(base, name)
const program = (file: string, body: string) => {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, `#!/bin/sh\n${body}\n`)
  chmodSync(file, 0o755)
}
/** A program that tells the version in a file. */
const agent = (file: string, name: string, version: string, rest = "") => {
  writeFileSync(at(`${name}.version`), version)
  program(file, `if [ "$1" = --version ]; then cat "${at(`${name}.version`)}"; exit; fi\necho "${name} $*" >> "${log}"\n${rest}`)
}

const web = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request) {
    const { pathname } = new URL(request.url)
    if (pathname.includes("claude-code")) return Response.json({ latest: "2.1.358", stable: "2.1.352" })
    if (pathname.includes("gemini")) return Response.json({ latest: "0.74.1" })
    if (pathname.includes("goose")) return Response.json({ tag_name: "v1.64.0" })
    if (pathname.includes("codex")) return Response.json({ latest: "0.180.0" })
    return new Response("no", { status: 500 })
  },
})
let stop = async () => {}
afterAll(async () => {
  await stop()
  web.stop(true)
  rmSync(base, { recursive: true, force: true })
})

test("finds and updates agents in a real server", async () => {
  for (const folder of [".config/opencode", "work", "bin"]) mkdirSync(at(folder), { recursive: true })
  agent(path.join(bin, "claude"), "claude", "2.1.355 (Claude Code)", `sleep 1; echo 2.1.358 > "${at("claude.version")}"`)
  agent(path.join(bin, "goose"), "goose", " 1.21.1", `echo "no room on the disk" >&2; exit 1`)
  agent(path.join(bin, "amp"), "amp", "0.0.5")
  agent(at("node/lib/node_modules/@google/gemini-cli/bin/gemini"), "gemini", "0.70.0")
  symlinkSync(at("node/lib/node_modules/@google/gemini-cli/bin/gemini"), path.join(bin, "gemini"))
  program(at("node/bin/npm"), `echo "npm $*" >> "${log}"; echo 0.74.1 > "${at("gemini.version")}"`)
  agent(at("brew/Cellar/codex/0.46.0/bin/codex"), "codex", "codex-cli 0.46.0")
  symlinkSync(at("brew/Cellar/codex/0.46.0/bin/codex"), path.join(bin, "codex"))
  agent(at("brew/Cellar/opencode-v2/2.6.7/bin/opencode"), "opencode", "opencode v2.6.7")
  symlinkSync(at("brew/Cellar/opencode-v2/2.6.7/bin/opencode"), path.join(bin, "opencode"))
  program(path.join(bin, "brew"), `echo "brew $*" >> "${log}"\ncase "$*" in *info*codex*) echo 'Warning: No available formula with the name "codex".' >&2; exit 1;; *info*) echo '{"formulae":[{"versions":{"stable":"2.7.0"},"pinned":false}],"casks":[]}';; *upgrade*) echo "Already installed";; esac`)

  // A copy, to put a new version in its place later.
  for (const part of ["src", "gui", "package.json"]) cpSync(path.resolve(import.meta.dir, "..", part), at(`plugin/${part}`), { recursive: true })
  symlinkSync(path.resolve(import.meta.dir, "../node_modules"), at("plugin/node_modules"))
  writeFileSync(at(".config/opencode/opencode.json"), JSON.stringify({ plugins: [{ package: at("plugin"), options: { origin: `http://127.0.0.1:${web.port}`, folders: [bin, "/bin", "/usr/bin"] } }] }))
  const port = 40_000 + Math.floor(Math.random() * 20_000)
  const password = crypto.randomUUID()
  const { XDG_CONFIG_HOME, XDG_DATA_HOME, XDG_STATE_HOME, XDG_CACHE_HOME, ...env } = process.env
  const server = Bun.spawn([process.env.OPENCODE_BIN ?? "opencode", "serve", "--port", String(port), "--hostname", "127.0.0.1"], {
    cwd: at("work"), stdout: "ignore", stderr: "ignore",
    env: { ...env, HOME: base, OPENCODE_SERVER_PASSWORD: password, OPENCODE_PASSWORD: password, OPENCODE_DISABLE_AUTOUPDATE: "1" },
  })
  stop = async () => {
    // `opencode` may be a script that starts the server and doesn't take it along.
    Bun.spawnSync(["pkill", "-P", String(server.pid)])
    server.kill()
    await server.exited
  }
  const rpc = async (method: string, input: object = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/rpc/opencode-agent-updates/${method}`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Basic ${btoa(`opencode:${password}`)}` }, body: JSON.stringify({ input }),
    })
    return response.ok ? ((await response.json()) as any).output : undefined
  }
  const until = async <T>(check: () => Promise<T | undefined | false>) => {
    for (const end = Date.now() + 30_000; Date.now() < end; await Bun.sleep(150)) {
      const value = await check().catch(() => undefined)
      if (value) return value
    }
    throw new Error("Timed out")
  }
  const { agents } = await until(() => rpc("list"))
  const by = (list: any[]) => Object.fromEntries(list.map((item) => [item.id, item]))
  expect(by(agents)).toMatchObject({
    claude: { version: "2.1.355", latest: "2.1.358", newer: true, via: "own", command: "claude update" },
    goose: { version: "1.21.1", latest: "1.64.0", newer: true, command: "goose update" },
    gemini: { version: "0.70.0", latest: "0.74.1", via: "npm", command: `npm install -g --prefix ${at("node")} @google/gemini-cli@latest` },
    opencode: { version: "2.6.7", latest: "2.7.0", newer: true, via: "brew", command: "brew upgrade --formula opencode-v2" },
    codex: { version: "0.46.0", latest: "0.180.0", newer: true, via: "brew", problem: "gone" },
    amp: { version: "0.0.5", newer: false, problem: "offline" },
  })
  expect(agents.length).toBe(6)
  expect(by(agents).codex.command).toBeUndefined()

  // For a look in the app: HOLD names a file, and the server stays up until it is removed.
  if (process.env.HOLD) {
    writeFileSync(process.env.HOLD, JSON.stringify({ port, password, base }))
    while (existsSync(process.env.HOLD)) await Bun.sleep(300)
    return
  }

  // Looking changes nothing.
  expect(readFileSync(log, "utf8")).not.toMatch(/upgrade|install|claude|goose/)
  expect((await rpc("update", { ids: ["claude", "claude", "goose", "gemini", "opencode", "codex", "rm -rf"] })).started).toEqual(["claude", "goose", "gemini", "opencode"])
  expect((await rpc("update", { ids: ["claude", "goose"] })).started).toEqual([])
  expect(by((await rpc("list")).agents)).toMatchObject({ claude: { update: "running" }, goose: { update: "waiting" } })
  const done = by(await until(async () => {
    const list = (await rpc("list")).agents
    return list.every((item: any) => !["waiting", "running"].includes(item.update)) && list
  }))
  expect(done).toMatchObject({
    claude: { version: "2.1.358", newer: false, update: "done" },
    goose: { version: "1.21.1", newer: true, update: "failed", output: "no room on the disk" },
    gemini: { version: "0.74.1", newer: false, update: "done" },
    opencode: { version: "2.6.7", update: "same" },
  })
  expect(readFileSync(log, "utf8").split("\n").filter((line) => /update$|upgrade|install/.test(line))).toEqual(["claude update", "goose update", `npm install -g --prefix ${at("node")} @google/gemini-cli@latest`, "brew upgrade --formula opencode-v2"])

  // A new version of the plugin works at once, not only after the server's next start.
  const change = (file: string, from: string, to: string) => {
    const text = readFileSync(at(`plugin/${file}`), "utf8")
    expect(text).toContain(from)
    writeFileSync(at(`plugin/${file}`), text.replace(from, to))
  }
  change("src/agents.ts", 'name: "Claude Code"', 'name: "Claude Next"')
  change("package.json", '"version": "', '"version": "9')
  await until(async () => by((await rpc("list")).agents).claude.name === "Claude Next")
}, process.env.HOLD ? 1_800_000 : 60_000)
