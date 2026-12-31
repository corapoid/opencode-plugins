import { Rpc } from "@opencode/plugin/rpc"

/** What installed an agent, and so what updates it. `own` is the agent's own updater. */
export type Via = "brew" | "cask" | "npm" | "bun" | "pnpm" | "own"

/** Why the newest version is unknown or can't be installed from here. */
export type Problem = "offline" | "gone" | "pinned" | "no_updater" | "no_version"

export interface Agent {
  readonly id: string
  readonly name: string
  readonly version?: string
  readonly latest?: string
  readonly newer: boolean
  readonly via: Via
  /** The command an update runs. Missing where there is none. */
  readonly command?: string
  readonly problem?: Problem
  /** Its last update since the server started. */
  readonly update?: "waiting" | "running" | "done" | "same" | "failed"
  /** The end of what a failed update printed. */
  readonly output?: string
}

const object = { type: "object" } as const

export const AgentsRpc = Rpc.define({
  id: "opencode-agent-updates",
  methods: {
    list: {
      input: { type: "object", properties: { fresh: { type: "boolean" } }, additionalProperties: false },
      output: { type: "object", properties: { agents: { type: "array", items: object }, at: { type: "number" } }, required: ["agents", "at"] },
    },
    /** Starts and returns. `list` tells how it goes. */
    update: {
      input: { type: "object", properties: { ids: { type: "array", items: { type: "string" } } }, required: ["ids"], additionalProperties: false },
      output: { type: "object", properties: { started: { type: "array", items: { type: "string" } } }, required: ["started"] },
    },
  },
  events: {},
})
