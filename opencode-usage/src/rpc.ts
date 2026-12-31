import { Rpc } from "@opencode/plugin/rpc"

/** A limit and how much of it is used. */
export interface Meter {
  /** What it limits: a stretch of time, a model's week, a key, a budget. */
  readonly kind: "five_hour" | "day" | "week" | "month" | "period" | "model_week" | "credits" | "key" | "budget" | "requests"
  /** A name of its own, such as the model of `model_week`. */
  readonly name?: string
  /** Missing where there is an amount but no limit. */
  readonly percent?: number
  /** Milliseconds since the epoch. */
  readonly resetsAt?: number
  readonly used?: number
  readonly limit?: number
  readonly unit?: "usd" | "count"
}

/** Why there is nothing to show. */
export type Problem =
  | "unsupported"
  | "no_limits"
  | "signed_out"
  | "no_key"
  | "busy"
  | "offline"
  | "failed"
  | "no_claude"
  | "no_codex"
  | "old_codex"
  | "codex_signed_out"
  | "other_account"

export interface Usage {
  readonly plan?: string
  readonly meters: readonly Meter[]
  readonly problem?: Problem
  /** When the provider said so. */
  readonly at: number
}

export interface Source {
  /** What `usage` takes. */
  readonly id: string
  readonly name: string
  /** The providers of the model picker that draw on it. */
  readonly providers: readonly string[]
  /** OpenCode's own server already reports these limits, so the interface asks it instead of `usage`. */
  readonly console?: boolean
}

const object = { type: "object" } as const

export const UsageRpc = Rpc.define({
  id: "opencode-usage",
  methods: {
    sources: {
      input: { type: "object", additionalProperties: false },
      output: { type: "object", properties: { sources: { type: "array", items: object } }, required: ["sources"] },
    },
    usage: {
      input: { type: "object", properties: { id: { type: "string" }, fresh: { type: "boolean" } }, required: ["id"], additionalProperties: false },
      output: { type: "object", properties: { usage: object }, required: ["usage"] },
    },
  },
  events: {},
})
