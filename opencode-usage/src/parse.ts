// What the providers answer, turned into meters. Nothing here asks anybody anything.
import type { Meter, Usage } from "./rpc.ts"

type Answer = Omit<Usage, "at">

const record = (value: unknown): Record<string, any> => (value && typeof value === "object" && !Array.isArray(value) ? (value as any) : {})
const number = (value: unknown) => {
  const parsed = typeof value === "string" && value.trim() ? Number(value) : value
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : undefined
}
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 60) : undefined)
/** A date as text, or as seconds since the epoch. */
const time = (value: unknown) => {
  const parsed = typeof value === "number" ? value * 1000 : typeof value === "string" ? Date.parse(value) : NaN
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : undefined
}
const share = (percent: number) => Math.min(100, Math.max(0, Math.round(percent * 10) / 10))

/** A meter without the fields it has no value for: an answer to the interface can't hold `undefined`. */
const meter = (input: { [K in keyof Meter]: Meter[K] | undefined }) => {
  const percent = input.percent ?? (input.used !== undefined && input.limit ? (input.used / input.limit) * 100 : undefined)
  const all = { ...input, percent: percent === undefined ? undefined : share(percent) }
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)) as unknown as Meter
}
const answer = (plan: string | undefined, meters: readonly Meter[]): Answer => ({ ...(plan ? { plan } : {}), meters, ...(meters.length ? {} : { problem: "no_limits" as const }) })

/** The limits of a Claude subscription, from Claude Code or from Anthropic's own endpoint. */
export function claude(limits: unknown, plan?: unknown): Answer {
  const data = record(limits)
  const window = (kind: Meter["kind"], value: unknown, name?: string) => {
    const percent = number(record(value).utilization_precise) ?? number(record(value).utilization)
    return percent === undefined ? [] : [meter({ kind, name, percent, resetsAt: time(record(value).resets_at) })]
  }
  const scoped = (Array.isArray(data.limits) ? data.limits.map(record) : [])
    .filter((item) => item.kind === "weekly_scoped")
    .flatMap((item) => {
      const name = text(record(record(item.scope).model).display_name)
      return name ? window("model_week", { utilization: item.percent_precise ?? item.percent, resets_at: item.resets_at }, name) : []
    })
  const named = [["seven_day_opus", "Opus"], ["seven_day_sonnet", "Sonnet"]].flatMap(([key, name]) => (scoped.some((item) => item.name === name) ? [] : window("model_week", data[key!], name)))
  const extra = record(data.extra_usage)
  const scale = 10 ** (number(extra.decimal_places) ?? 2)
  const [used, limit] = [number(extra.used_credits), number(extra.monthly_limit)]
  const dollars = extra.currency === undefined || extra.currency === null || extra.currency === "USD"
  const credits =
    extra.is_enabled === true && (used !== undefined || number(extra.utilization) !== undefined)
      ? [meter({ kind: "credits", percent: number(extra.utilization), ...(dollars ? { used: used === undefined ? undefined : used / scale, limit: limit === undefined ? undefined : limit / scale, unit: "usd" as const } : {}) })]
      : []
  return answer(text(plan), [...window("five_hour", data.five_hour), ...window("week", data.seven_day), ...scoped, ...named, ...credits])
}

const MINUTES: Record<number, Meter["kind"]> = { 300: "five_hour", 1440: "day", 10080: "week", 43200: "month", 43800: "month" }

/** One window of ChatGPT, whichever way it was asked for. */
const chatgptWindow = (percent: unknown, minutes: number | undefined, resetsAt: unknown, name?: string) =>
  number(percent) === undefined ? [] : [meter({ kind: MINUTES[Math.round(minutes ?? 0)] ?? "period", name, percent: number(percent), resetsAt: time(resetsAt) })]

/** `account/rateLimits/read` of the Codex CLI. */
export function codex(result: unknown): Answer {
  const main = record(record(result).rateLimits)
  const others = Object.values(record(record(result).rateLimitsByLimitId)).map(record).filter((item) => item.limitId !== main.limitId)
  const windows = (limits: Record<string, any>, name?: string) =>
    [limits.primary, limits.secondary].map(record).flatMap((item) => chatgptWindow(item.usedPercent, number(item.windowDurationMins), item.resetsAt, name))
  const own = record(main.individualLimit)
  const [used, limit] = [number(own.used), number(own.limit)]
  const spend = used === undefined ? [] : [meter({ kind: "month", used, limit, unit: own.unit === "usd" ? "usd" : "count", percent: limit === undefined ? undefined : 100 - (number(own.remainingPercent) ?? 100), resetsAt: time(own.resetsAt) })]
  return answer(text(main.planType), [...windows(main), ...others.flatMap((item) => windows(item, text(item.limitName) ?? text(item.limitId))), ...spend])
}

/** ChatGPT's own usage endpoint. */
export function chatgpt(data: unknown): Answer {
  const { rate_limit, plan_type } = record(data)
  const windows = [record(rate_limit).primary_window, record(rate_limit).secondary_window].map(record)
  return answer(text(plan_type), windows.flatMap((item) => chatgptWindow(item.used_percent, (number(item.limit_window_seconds) ?? 0) / 60, item.reset_at)))
}

/** The premium requests or AI credits of GitHub Copilot. */
export function copilot(data: unknown): Answer {
  const user = record(data)
  const quota = record(record(user.quota_snapshots).premium_interactions)
  const plan = text(user.copilot_plan)
  const resetsAt = time(user.quota_reset_date_utc ?? user.quota_reset_date)
  if (quota.unlimited === true) {
    const used = number(quota.credits_used)
    return answer(plan, used ? [meter({ kind: "requests", used, unit: "count", resetsAt })] : [])
  }
  const limit = number(quota.entitlement)
  const left = number(quota.quota_remaining ?? quota.remaining)
  if (!limit || left === undefined) return answer(plan, [])
  const remaining = number(quota.percent_remaining)
  return answer(plan, [meter({ kind: "requests", used: limit - left, limit, unit: "count", percent: remaining === undefined ? undefined : 100 - remaining, resetsAt })])
}

/** `GET /v1/key` of LLM Gateway: a plan's credits, and the limits of the key. */
export function llmgateway(data: unknown): Answer {
  const key = record(record(data).data)
  const plan = key.devPlan === "none" ? undefined : text(key.devPlan)
  const limited = (kind: Meter["kind"], used: unknown, limit: unknown, resetsAt?: unknown, name?: string) =>
    number(limit) ? [meter({ kind, name, used: number(used) ?? 0, limit: number(limit), resetsAt: time(resetsAt), unit: "usd" })] : []
  const meters = [
    ...(plan
      ? [
          ...limited("day", key.devPlanDailyCreditsUsed, key.devPlanDailyLimit, key.devPlanDayResetsAt),
          ...limited("model_week", key.devPlanPremiumCreditsUsed, key.devPlanPremiumWeeklyLimit, key.devPlanPremiumWeekResetsAt, "Premium"),
          ...limited("credits", key.devPlanCreditsUsed, key.devPlanCreditsLimit),
        ]
      : []),
    ...limited("period", key.periodUsage, key.periodLimit, key.periodResetsAt),
    ...limited("key", key.usage, key.limit),
  ]
  // Without any limit the key's spend still says something.
  return answer(plan, meters.length || !number(key.usage) ? meters : [meter({ kind: "key", used: number(key.usage), unit: "usd" })])
}

/** `GET /key/info` of a LiteLLM proxy: the budget of the key. */
export function litellm(data: unknown): Answer {
  const key = record(record(data).info)
  const used = number(key.spend)
  const limit = number(key.max_budget)
  return answer(undefined, used === undefined || (!used && !limit) ? [] : [meter({ kind: "budget", used, limit: limit || undefined, unit: "usd", resetsAt: time(key.budget_reset_at) })])
}
