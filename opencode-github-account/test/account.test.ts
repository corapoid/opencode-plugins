import { afterAll, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { hostsFile, makeAccounts, type Run } from "../src/gh.ts"

const accounts = require("../gui/accounts.js")
const read = (file: string) => readFileSync(path.join(import.meta.dir, "..", file), "utf8")

test("both languages have every message the interface asks for", () => {
  const [en, pl] = ["en", "pl"].map((lang) => JSON.parse(read(`gui/locales/${lang}.json`)))
  expect(Object.keys(pl)).toEqual(Object.keys(en))
  const holes = (text: string) => text.match(/\{\{\w+\}\}/g) ?? []
  for (const key of Object.keys(en)) expect([key, holes(pl[key])]).toEqual([key, holes(en[key])])
  const code = read("gui/init.js")
  for (const [, key] of code.matchAll(/\bt\("([\w.]+)"/g)) expect([key, key! in en]).toEqual([key, true])
  for (const [, key] of read("src/gh.ts").matchAll(/new Refusal\("(\w+)"/g)) expect([key, `error.${key}` in en]).toEqual([key, true])
  expect(Object.keys(en).filter((key) => !key.startsWith("error.") && !code.includes(`"${key}"`))).toEqual([])
})

test("shows the account of github.com, and hosts only when there are several", () => {
  const one = { host: "github.com", login: "a", name: "Ann", active: true }
  const work = { host: "ghe.example.com", login: "b", active: true, fixedBy: "GH_ENTERPRISE_TOKEN" }
  expect(accounts.activeOf([work, one])).toBe(one)
  expect(accounts.activeOf([work])).toBe(work)
  expect(accounts.detail([one], one)).toBe("Ann")
  expect(accounts.detail([one, work], work)).toBe("ghe.example.com")
  expect(accounts.fixedBy([one, work], { host: "ghe.example.com" })).toBe("GH_ENTERPRISE_TOKEN")
})

test("finds the file of GitHub CLI", () => {
  expect(hostsFile({ GH_CONFIG_DIR: "/x" } as any)).toBe("/x/hosts.yml")
  expect(hostsFile({ XDG_CONFIG_HOME: "/c", HOME: "/h" } as any)).toBe("/c/gh/hosts.yml")
  expect(hostsFile({ HOME: "/h" } as any)).toBe("/h/.config/gh/hosts.yml")
})

test("switches only between known accounts, and not away from a variable's", async () => {
  const calls: string[] = []
  let source = "keyring"
  let active = "a"
  const run: Run = async (args) => {
    calls.push(args.join(" "))
    if (args[1] === "status") return JSON.stringify({ hosts: { h: ["a", "b"].map((login) => ({ host: "h", login, active: login === active, state: "success", tokenSource: source })) } })
    if (args[1] === "switch") active = args.at(-1)!
    return JSON.stringify({ name: null, avatar_url: "u" })
  }
  const gh = makeAccounts(run)
  await expect(gh.switch("h", "--help")).rejects.toMatchObject({ code: "unknown" })
  expect((await gh.switch("h", "b")).map((item) => [item.login, item.active, item.avatar])).toEqual([["a", false, "u"], ["b", true, "u"]])
  expect(calls).toContain("auth switch --hostname h --user b")
  expect(calls.some((call) => call.includes("token"))).toBe(false)
  source = "GH_TOKEN"
  await expect(gh.switch("h", "a")).rejects.toMatchObject({ code: "fixed" })
})

const base = realpathSync(mkdtempSync(path.join(tmpdir(), "gh-account-")))
let stop = async () => {}
afterAll(async () => {
  await stop()
  rmSync(base, { recursive: true, force: true })
})

test("lists, switches and notices a switch from outside, in a real server", async () => {
  const hosts = path.join(base, ".config/gh/hosts.yml")
  for (const folder of [".config/gh", ".config/opencode", "work"]) mkdirSync(path.join(base, folder), { recursive: true })
  writeFileSync(hosts, "github.com:\n    user: octo-work\n")
  writeFileSync(path.join(base, ".config/opencode/opencode.json"), JSON.stringify({ plugins: [{ package: path.resolve(import.meta.dir, ".."), options: { gh: path.join(import.meta.dir, "fixtures/gh.mjs") } }] }))
  const port = 40_000 + Math.floor(Math.random() * 20_000)
  const password = crypto.randomUUID()
  const { XDG_CONFIG_HOME, XDG_DATA_HOME, XDG_STATE_HOME, XDG_CACHE_HOME, GH_CONFIG_DIR, ...env } = process.env
  const server = Bun.spawn([process.env.OPENCODE_BIN ?? "opencode", "serve", "--port", String(port), "--hostname", "127.0.0.1"], {
    cwd: path.join(base, "work"), stdout: "ignore", stderr: "ignore",
    env: { ...env, HOME: base, OPENCODE_SERVER_PASSWORD: password, OPENCODE_PASSWORD: password, OPENCODE_DISABLE_AUTOUPDATE: "1" },
  })
  stop = async () => {
    // `opencode` may be a script that starts the server and doesn't take it along.
    Bun.spawnSync(["pkill", "-P", String(server.pid)])
    server.kill()
    await server.exited
  }
  const headers = { "content-type": "application/json", authorization: `Basic ${btoa(`opencode:${password}`)}` }
  const url = `http://127.0.0.1:${port}/api`
  const rpc = async (method: string, input: object = {}) => {
    const response = await fetch(`${url}/rpc/opencode-github-account/${method}`, { method: "POST", headers, body: JSON.stringify({ input }) })
    return { ok: response.ok, ...((await response.json()) as any) }
  }
  const until = async (check: () => Promise<boolean> | boolean) => {
    for (const end = Date.now() + 25_000; Date.now() < end; await Bun.sleep(100)) if (await Promise.resolve().then(check).catch(() => false)) return
    throw new Error("Timed out")
  }
  await until(async () => (await rpc("list")).ok)
  if (process.env.HOLD) {
    writeFileSync(process.env.HOLD, JSON.stringify({ port, password, base }))
    await until(async () => false).catch(() => {})
    while (await Bun.file(process.env.HOLD).exists()) await Bun.sleep(300)
    return
  }
  const active = (answer: any) => answer.output.accounts.find((item: any) => item.active)
  expect(active(await rpc("list"))).toEqual({ host: "github.com", login: "octo-work", active: true, ok: true, name: "Octo at Work", avatar: "https://avatars.githubusercontent.com/u/583231?v=4" })
  expect(active(await rpc("switch", { host: "github.com", login: "octocat" })).login).toBe("octocat")
  expect(readFileSync(hosts, "utf8")).toContain("user: octocat")
  expect(await rpc("switch", { host: "github.com", login: "nobody" })).toMatchObject({ ok: false, type: "refused", data: { code: "unknown" } })

  let events = ""
  const stream = await fetch(`${url}/event`, { headers })
  void (async () => {
    for await (const chunk of stream.body as any) events += new TextDecoder().decode(chunk)
  })().catch(() => {})
  await Bun.sleep(2500)
  events = ""
  writeFileSync(hosts, "github.com:\n    user: octo-work\n")
  await until(() => events.includes("rpc.opencode-github-account.changed"))
  expect(active(await rpc("list")).login).toBe("octo-work")
}, 200_000)
