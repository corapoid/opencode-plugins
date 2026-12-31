import { createHash } from "node:crypto"
import { converse } from "./cli.ts"
import * as parse from "./parse.ts"
import type { Problem, Source, Usage } from "./rpc.ts"

type Answer = Omit<Usage, "at">
export type Login = { type: "oauth"; methodID?: string; access: string; metadata?: Record<string, unknown> } | { type: "key"; key: string } | { type: "external" }
/** The parts of a configured provider that matter here. */
export interface Provider {
  readonly id: string
  readonly canonical?: string
  readonly integrationID?: string
  readonly name: string
  readonly settings?: Readonly<Record<string, unknown>>
}
export interface Options {
  readonly claude: string
  readonly codex: string
  /** Replaces the addresses of the providers, in tests. */
  readonly origin?: string
}

const none = (problem: Problem): Answer => ({ meters: [], problem })
const kindOf = (provider: Provider) => [provider.id, provider.canonical, provider.integrationID].find((id) => id !== undefined && id in readers)

/** What to show usage of: every configured provider, with those that share OpenCode Console in one. */
export function sourcesOf(providers: readonly Provider[]): Source[] {
  const shared = providers.filter((item) => item.integrationID === "opencode" || item.id === "opencode")
  const rest = providers.filter((item) => !shared.includes(item)).map((item) => ({ id: item.id, name: item.name, providers: [item.id] }))
  const known = (id: string) => Number(kindOf(providers.find((item) => item.id === id)!) === undefined)
  return [...rest, ...(shared.length ? [{ id: "opencode", name: "OpenCode Console", providers: shared.map((item) => item.id), console: true }] : [])].sort(
    (a, b) => ("console" in a ? 0 : known(a.id)) - ("console" in b ? 0 : known(b.id)) || a.name.localeCompare(b.name),
  )
}

async function get(url: string, headers: Record<string, string>, read: (data: unknown) => Answer): Promise<Answer> {
  try {
    // A redirect could take the key to somebody else.
    const response = await fetch(url, { headers: { accept: "application/json", "user-agent": "opencode-usage", ...headers }, redirect: "error", signal: AbortSignal.timeout(10_000) })
    if (response.ok) return read(await response.json())
    await response.body?.cancel()
    return none(response.status === 401 || response.status === 403 ? "signed_out" : response.status === 429 ? "busy" : "failed")
  } catch (error) {
    return none(error instanceof SyntaxError ? "failed" : "offline")
  }
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
const keyOf = (provider: Provider, login: Login | undefined) => (login?.type === "key" ? login.key : typeof provider.settings?.apiKey === "string" ? provider.settings.apiKey : login?.type === "oauth" ? login.access : undefined)

/** Claude Code tells its limits without a prompt, so nothing is spent, and keeps its sign-in to itself. */
async function claudeCode(provider: Provider, options: Options): Promise<Answer> {
  const folder = [provider.settings?.configDir].flat()[0]
  const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--strict-mcp-config", "--setting-sources", "", "--tools", ""]
  const ask = (id: string, request: object) => ({ type: "control_request", request_id: id, request })
  const result = await converse(
    options.claude,
    args,
    [ask("start", { subtype: "initialize" }), ask("usage", { subtype: "get_usage", skip_behaviors: true })],
    (message) => (message.type === "control_response" && message.response?.request_id === "usage" ? message.response : undefined),
    { CLAUDECODE: undefined, ...(typeof folder === "string" ? { CLAUDE_CONFIG_DIR: folder.replace(/^~(?=\/)/, process.env.HOME ?? "~") } : {}) },
  )
  if (result === "missing") return none("no_claude")
  const usage = result?.response
  if (!usage) return none("failed")
  if (!usage.rate_limits) return none(usage.rate_limits_available === false ? "no_limits" : "signed_out")
  return parse.claude(usage.rate_limits, usage.subscription_type)
}

/**
 * OpenAI doesn't tell the limits to the token of "Sign in with ChatGPT", but does to the Codex CLI, which keeps its own
 * sign-in. That can be another account's, so the two are compared.
 */
async function codexCli(login: Login & { type: "oauth" }, options: Options): Promise<Answer> {
  // The two answers come in either order.
  const answers: { 1?: any; 2?: any } = {}
  const both = await converse(
    options.codex,
    ["app-server"],
    [
      { id: 0, method: "initialize", params: { clientInfo: { name: "opencode-usage", title: "opencode usage", version: "0.1.0" } } },
      { method: "initialized" },
      { id: 1, method: "account/read", params: { refreshToken: false } },
      { id: 2, method: "account/rateLimits/read" },
    ],
    (message) => {
      if (message.id === 1 || message.id === 2) answers[message.id as 1 | 2] = message
      return answers[1] && answers[2] ? answers : undefined
    },
  )
  if (both === "missing") return none("no_codex")
  if (!both) return none("failed")
  const { 1: who, 2: limits } = both
  // Older versions know neither request.
  if (who.error && limits.error) return none("old_codex")
  const account = who.result?.account
  if (account?.type !== "chatgpt") return none("codex_signed_out")
  const mine = login.metadata?.email
  if (typeof mine === "string" && typeof account.email === "string" && mine.toLowerCase() !== account.email.toLowerCase()) return none("other_account")
  return limits.error ? none("failed") : parse.codex(limits.result)
}

type Reader = (provider: Provider, login: Login | undefined, options: Options) => Promise<Answer> | Answer

const readers: Record<string, Reader> = {
  "claude-agent": (provider, _, options) => claudeCode(provider, options),
  anthropic: (_, login, options) =>
    login?.type === "oauth" ? get(`${options.origin ?? "https://api.anthropic.com"}/api/oauth/usage`, { ...bearer(login.access), "anthropic-beta": "oauth-2025-04-20" }, parse.claude) : none("no_limits"),
  openai: (_, login, options) => {
    if (login?.type !== "oauth") return none("no_limits")
    if (login.methodID === "chatgpt-token-sharing") return codexCli(login, options)
    const account = login.metadata?.accountId ?? login.metadata?.accountID
    return get(`${options.origin ?? "https://chatgpt.com"}/backend-api/wham/usage`, { ...bearer(login.access), ...(typeof account === "string" ? { "chatgpt-account-id": account } : {}) }, parse.chatgpt)
  },
  "github-copilot": (_, login, options) =>
    login?.type === "oauth" ? get(`${options.origin ?? "https://api.github.com"}/copilot_internal/user`, { authorization: `token ${login.access}` }, parse.copilot) : none("no_limits"),
  llmgateway: (provider, login, options) => {
    const key = keyOf(provider, login)
    return key ? get(`${options.origin ?? "https://api.llmgateway.io"}/v1/key`, bearer(key), parse.llmgateway) : none("no_key")
  },
  litellm: (provider, login) => {
    const key = keyOf(provider, login)
    const base = provider.settings?.baseURL
    // The key goes only to the proxy it belongs to.
    if (!key || typeof base !== "string" || !/^https?:\/\//.test(base)) return none("no_key")
    return get(`${base.replace(/\/+$/, "").replace(/\/v1$/, "")}/key/info`, bearer(key), parse.litellm)
  },
}

const SECOND = 1000
type Kept = { at: number; until: number; value: Promise<Usage> }
/** OpenCode loads the plugin once for every open folder, and the providers count requests of all of them. */
const kept: Map<string, Kept> = ((globalThis as any)[Symbol.for("opencode-usage/kept")] ??= new Map())

/** The usage behind a provider. Asks at most once in 10 seconds, and on its own once in a minute. */
export function usageOf(provider: Provider, login: Login | undefined, options: Options, fresh = false, now = Date.now()): Promise<Usage> {
  const kind = kindOf(provider)
  if (!kind) return Promise.resolve({ ...none("unsupported"), at: now })
  const secret = login?.type === "oauth" ? login.access : (keyOf(provider, login) ?? "")
  const key = createHash("sha256").update(JSON.stringify([provider.id, secret, provider.settings?.baseURL, provider.settings?.configDir, options])).digest("hex")
  const last = kept.get(key)
  if (last && now < Math.max(last.until, last.at + (fresh ? 10 : 60) * SECOND)) return last.value
  for (const [id, item] of kept) if (now - item.at > 3600 * SECOND) kept.delete(id)
  const entry: Kept = {
    at: now,
    until: 0,
    value: Promise.resolve(readers[kind]!(provider, login, options)).then(
      (answer) => {
        // Told to slow down, so it waits five minutes.
        if (answer.problem === "busy") entry.until = now + 300 * SECOND
        return { ...answer, at: Date.now() }
      },
      () => ({ ...none("failed"), at: Date.now() }),
    ),
  }
  kept.set(key, entry)
  return entry.value
}
