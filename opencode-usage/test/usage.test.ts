import { afterAll, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import * as parse from "../src/parse.ts"
import { sourcesOf, usageOf, type Login } from "../src/sources.ts"

const meters = require("../gui/meters.js")
const read = (file: string) => readFileSync(path.join(import.meta.dir, "..", file), "utf8")
const fixture = (name: string) => path.join(import.meta.dir, "fixtures", name)

test("both languages have every message the interface asks for", () => {
  const [en, pl] = ["en", "pl"].map((lang) => JSON.parse(read(`gui/locales/${lang}.json`)))
  expect(Object.keys(pl)).toEqual(Object.keys(en))
  const holes = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort()
  for (const key of Object.keys(en)) expect([key, holes(pl[key])]).toEqual([key, holes(en[key])])
  for (const [, key] of read("gui/init.js").matchAll(/\bt\("([\w.]+)"/g)) expect([key, key! in en]).toEqual([key, true])
  const names = (type: string) => [...read("src/rpc.ts").split(type)[1]!.split(/\n\n|\n  \/\*\*/)[0]!.matchAll(/"(\w+)"/g)].map((match) => match[1])
  for (const kind of names("kind:")) expect([kind, `meter.${kind}` in en]).toEqual([kind, true])
  for (const problem of names("type Problem =")) expect([problem, `problem.${problem}` in en]).toEqual([problem, true])
})

test("reads what each provider answers", () => {
  const reset = "2026-12-31T03:30:00+00:00"
  const at = Date.parse(reset)
  expect(parse.claude({ five_hour: { utilization: 5, utilization_precise: 4.8, resets_at: reset }, seven_day: null, seven_day_opus: { utilization: 7 }, extra_usage: { is_enabled: true, used_credits: 250, monthly_limit: 1000, currency: "USD", decimal_places: 2 } }, "max")).toEqual({
    plan: "max",
    meters: [{ kind: "five_hour", percent: 4.8, resetsAt: at }, { kind: "model_week", name: "Opus", percent: 7 }, { kind: "credits", percent: 25, used: 2.5, limit: 10, unit: "usd" }],
  })
  expect(parse.chatgpt({ plan_type: "pro", rate_limit: { primary_window: { used_percent: 12, limit_window_seconds: 18000, reset_at: at / 1000 }, secondary_window: null } })).toEqual({ plan: "pro", meters: [{ kind: "five_hour", percent: 12, resetsAt: at }] })
  expect(parse.codex({ rateLimits: { limitId: "codex", individualLimit: { unit: "credit", used: "3", limit: "unlimited", remainingPercent: 100, resetsAt: at / 1000 } } }).meters).toEqual([{ kind: "month", used: 3, unit: "count", resetsAt: at }])
  expect(parse.copilot({ copilot_plan: "business", quota_reset_date: "2027-01-01", quota_snapshots: { premium_interactions: { entitlement: 300, remaining: 75, percent_remaining: 25 } } })).toEqual({ plan: "business", meters: [{ kind: "requests", used: 225, limit: 300, unit: "count", percent: 75, resetsAt: Date.parse("2027-01-01") }] })
  expect(parse.llmgateway({ data: { usage: "31.42", limit: null, periodLimit: "50", periodUsage: "10", periodResetsAt: reset, devPlan: "none", devPlanDailyLimit: "0" } })).toEqual({ meters: [{ kind: "period", used: 10, limit: 50, unit: "usd", percent: 20, resetsAt: at }] })
  expect(parse.litellm({ info: { spend: 12.5, max_budget: 10, budget_reset_at: reset } })).toEqual({ meters: [{ kind: "budget", used: 12.5, limit: 10, unit: "usd", percent: 100, resetsAt: at }] })
  // Anything unexpected is no limits rather than a crash.
  for (const reader of Object.values(parse)) for (const odd of [null, [], "x", {}, { data: 1, info: [], rate_limit: "?" }]) expect(reader(odd)).toEqual({ meters: [], problem: "no_limits" })
})

test("the ring shows the limit the chat's model reaches first", () => {
  const all = [{ kind: "five_hour", percent: 42 }, { kind: "model_week", name: "Fable", percent: 78 }, { kind: "key", used: 3 }]
  expect(meters.tightest(all, "Claude Fable 5").percent).toBe(78)
  expect(meters.tightest(all, "Claude Opus 5.6").percent).toBe(42)
  expect(meters.tightest([], "x")).toBe(null)
  expect([74, 75, 90].map(meters.toneOf)).toEqual(["accent", "warning", "danger"])
  expect(meters.consoleUsage({ ok: true, json: { data: null } }, 1)).toEqual({ meters: [], problem: "console", at: 1 })
  expect(meters.consoleUsage({ ok: true, json: { data: { workspace: {}, budgets: [{ spent: 5, limit: 20, resetsAt: 9 }] } } }, 1).meters).toEqual([{ kind: "budget", used: 5, limit: 20, unit: "usd", percent: 25, resetsAt: 9 }])
})

test("providers of OpenCode Console are one, and those without limits come last", () => {
  const list = sourcesOf([{ id: "llama.cpp", name: "A local one" }, { id: "opencode", name: "Zen" }, { id: "opencode-go", integrationID: "opencode", name: "Go" }, { id: "openai", name: "OpenAI" }, { id: "work", canonical: "litellm", name: "Work" }])
  expect(list.map((item) => item.id)).toEqual(["openai", "opencode", "work", "llama.cpp"])
  expect(list[1]!.providers).toEqual(["opencode", "opencode-go"])
})

const seen: { path: string; key: string | null }[] = []
let status = 200
const web: ReturnType<typeof Bun.serve> = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request): Response {
    const { pathname } = new URL(request.url)
    seen.push({ path: pathname, key: request.headers.get("authorization") })
    if (pathname === "/moved/key/info") return Response.redirect(`http://127.0.0.1:${web.port}/key/info`)
    if (status !== 200) return new Response("the key sk-secret is bad", { status })
    if (pathname === "/key/info") return Response.json({ info: { spend: 18.2, max_budget: 25, budget_reset_at: new Date(Date.now() + 86400e3 * 9).toISOString() } })
    if (pathname === "/v1/key") return Response.json({ data: { usage: "4.1", limit: "20", devPlan: "none" } })
    if (pathname === "/v1/models") return Response.json({ data: [] })
    return Response.json({})
  },
})
const origin = `http://127.0.0.1:${web.port}`
const options = { claude: fixture("claude.mjs"), codex: fixture("codex.mjs"), origin }
const oauth = (email: string): Login => ({ type: "oauth", methodID: "chatgpt-token-sharing", access: `a-${email}`, metadata: { email } })
const openai = { id: "openai", name: "OpenAI" }

test("asks Claude Code and Codex without a prompt, and says what is wrong with them", async () => {
  const claude = { id: "claude-agent", name: "Claude" }
  const [good, muted, missing, codex, other, old, gone] = await Promise.all([
    usageOf(claude, { type: "external" }, options),
    usageOf({ ...claude, settings: { configDir: "/mute" } }, undefined, { ...options, claude: "false" }),
    usageOf(claude, undefined, { ...options, claude: "/no/claude" }),
    usageOf(openai, oauth("Octo@example.com"), options),
    usageOf(openai, oauth("else@example.com"), options),
    (async () => {
      const file = path.join(base, "old-codex")
      writeFileSync(file, `#!/bin/sh\nCODEX_FAKE=old exec ${fixture("codex.mjs").replace(/ /g, "\\ ")}\n`, { mode: 0o755 })
      return usageOf(openai, oauth("octo@example.com"), { ...options, codex: file })
    })(),
    usageOf(openai, oauth("octo@example.com"), { ...options, codex: "/no/codex" }),
  ])
  expect(good).toMatchObject({ plan: "team", meters: [{ kind: "five_hour", percent: 41.8 }, { kind: "week", percent: 0.6 }, { kind: "model_week", name: "Fable", percent: 78 }] })
  expect(codex).toMatchObject({ plan: "plus", meters: [{ kind: "five_hour", percent: 12 }, { kind: "week", percent: 91 }] })
  expect([muted, missing, other, old, gone].map((item) => item.problem)).toEqual(["failed", "no_claude", "other_account", "old_codex", "no_codex"])
})

test("sends a key only to its own proxy, asks rarely, and keeps answers of others out", async () => {
  const proxy = (base: string) => ({ id: "litellm", name: "LiteLLM", settings: { baseURL: base, apiKey: "sk-1" } })
  seen.length = 0
  const now = Date.now()
  const ask = (fresh: boolean, after: number) => usageOf(proxy(`${origin}/v1/`), undefined, options, fresh, now + after)
  expect((await ask(false, 0)).meters[0]).toMatchObject({ kind: "budget", percent: 72.8 })
  await ask(false, 59_000)
  await ask(true, 9_000)
  expect(seen).toEqual([{ path: "/key/info", key: "Bearer sk-1" }])
  await ask(true, 11_000)
  expect(seen.length).toBe(2)
  expect((await usageOf(proxy(`${origin}/moved`), undefined, options)).problem).toBe("offline")
  expect(seen.filter((item) => item.path === "/key/info").length).toBe(2)
  expect((await usageOf({ ...proxy(""), settings: { apiKey: "sk-1" } }, undefined, options)).problem).toBe("no_key")
  status = 429
  const busy = (after: number) => usageOf(proxy(`${origin}/busy`), undefined, options, true, now + after)
  expect((await busy(0)).problem).toBe("busy")
  const count = seen.length
  await busy(290_000)
  expect(seen.length).toBe(count)
  status = 401
  const refused = await usageOf(proxy(`${origin}/refused`), undefined, options)
  expect(refused.problem).toBe("signed_out")
  expect(JSON.stringify(refused)).not.toContain("sk-")
  status = 200
})

const base = realpathSync(mkdtempSync(path.join(tmpdir(), "usage-")))
let stop = async () => {}
afterAll(async () => {
  await stop()
  web.stop(true)
  rmSync(base, { recursive: true, force: true })
})

test("answers in a real server", async () => {
  for (const folder of [".config/opencode", "work"]) mkdirSync(path.join(base, folder), { recursive: true })
  const model = (name: string) => ({ name, limit: { context: 100_000, output: 8_000 } })
  const local = { package: "@opencode/ai/providers/openai-compatible" }
  writeFileSync(
    path.join(base, ".config/opencode/opencode.json"),
    JSON.stringify({
      model: "claude-demo/fable",
      plugins: [{ package: path.resolve(import.meta.dir, ".."), options }],
      providers: {
        "claude-demo": { ...local, name: "Claude Agent", canonical: "claude-agent", settings: { baseURL: origin, apiKey: "none" }, models: { opus: model("Claude Opus"), fable: model("Claude Fable") } },
        litellm: { ...local, name: "LiteLLM", settings: { baseURL: `${origin}/v1`, apiKey: "sk-config" }, models: { "team-gpt": model("Team GPT") } },
        "llama.cpp": { ...local, name: "llama.cpp", settings: { baseURL: `${origin}/v1` }, models: { tiny: model("Tiny") } },
      },
    }),
  )
  const port = 40_000 + Math.floor(Math.random() * 20_000)
  const password = crypto.randomUUID()
  const { XDG_CONFIG_HOME, XDG_DATA_HOME, XDG_STATE_HOME, XDG_CACHE_HOME, ANTHROPIC_API_KEY, OPENAI_API_KEY, LITELLM_API_KEY, ...env } = process.env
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
  const rpc = async (method: string, input: object = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/rpc/opencode-usage/${method}`, { method: "POST", headers, body: JSON.stringify({ input }) })
    return { ok: response.ok, ...((await response.json()) as any) }
  }
  const until = async (check: () => Promise<boolean>) => {
    for (const end = Date.now() + 25_000; Date.now() < end; await Bun.sleep(100)) if (await check().catch(() => false)) return
    throw new Error("Timed out")
  }
  await until(async () => (await rpc("sources")).output?.sources.length >= 3)
  if (process.env.HOLD) {
    writeFileSync(process.env.HOLD, JSON.stringify({ port, password, base }))
    while (await Bun.file(process.env.HOLD).exists()) await Bun.sleep(300)
    return
  }
  const { sources } = (await rpc("sources")).output
  expect(sources.map((item: any) => item.id)).toContain("litellm")
  expect(sources.at(-1)).toEqual({ id: "llama.cpp", name: "llama.cpp", providers: ["llama.cpp"] })
  expect((await rpc("usage", { id: "claude-demo" })).output.usage).toMatchObject({ plan: "team", meters: [{ percent: 41.8 }, {}, { name: "Fable" }] })
  seen.length = 0
  expect((await rpc("usage", { id: "litellm", fresh: true })).output.usage.meters[0]).toMatchObject({ used: 18.2, limit: 25 })
  expect(seen).toContainEqual({ path: "/key/info", key: "Bearer sk-config" })
  expect((await rpc("usage", { id: "llama.cpp" })).output.usage.problem).toBe("unsupported")
  expect((await rpc("usage", { id: "nobody" })).output.usage.problem).toBe("unsupported")
}, 280_000)
