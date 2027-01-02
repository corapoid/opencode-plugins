import { Rpc } from "@opencode/plugin/rpc"

const empty = { type: "object", additionalProperties: false } as const
const byID = {
  type: "object",
  properties: { id: { type: "string" } },
  required: ["id"],
  additionalProperties: false,
} as const
const started = { type: "object", properties: { id: { type: "string" } }, required: ["id"] } as const

/** Everything a method throws arrives as this: OpenCode keeps the message of any other error to itself. */
const errors = { refused: { type: "object" } } as const

const list = (items: string) => ({ type: "object", properties: { [items]: { type: "array", items: { type: "object" } } }, required: [items] }) as const

/** What the board in OpenCode Desktop, or any other client, can do with the fleet of the current folder's project. */
export const Fleet = Rpc.define({
  id: "opencode-orchestrator",
  methods: {
    /** `lang` is the interface language, for the notices the plugin writes into sessions. */
    list: { input: { type: "object", properties: { lang: { type: "string" } }, additionalProperties: false }, output: list("workers"), errors },
    stop: { input: byID, output: started, errors },
    retry: { input: byID, output: started, errors },
    merge: { input: byID, output: started, errors },
    mergeReviewed: {
      input: { ...byID, properties: { ...byID.properties, head: { type: "string", minLength: 1 } }, required: ["id", "head"] },
      output: started, errors,
    },
    beforeReview:{input:{...byID,properties:{...byID.properties,head:{type:"string"},required:{type:"boolean"}},required:["id","head","required"]},output:{type:"object"},errors},
    review: { input: {...byID,properties:{...byID.properties,head:{type:"string"}}}, output: started, errors },
    issues: {
      input: {
        type: "object",
        properties: { state: { type: "string", enum: ["open", "closed"] }, after: { type: "string" } },
        required: ["state"],
        additionalProperties: false,
      },
      output: list("issues"), errors,
    },
    startIssue: {
      input: {
        type: "object",
        properties: { number: { type: "integer", minimum: 1 }, session: { type: "string" }, factoryModel: { type: "string", minLength: 3 } },
        required: ["number"],
        additionalProperties: false,
      },
      output: started, errors,
    },
    settings: { input: empty, output: { type: "object" }, errors },
    saveSettings: {
      input: { type: "object", properties: { settings: { type: "object" } }, required: ["settings"], additionalProperties: false },
      output: { type: "object" }, errors,
    },
  },
  events: {
    updated: { schema: empty },
  },
})

/** One card of the board. */
export interface Card {
  readonly id: string
  readonly kind: "worker" | "reviewer"
  readonly title: string
  readonly status: string
  readonly column: string
  /** It has stopped, and goes on only after someone answers or decides. */
  readonly attention: boolean
  /** Who works on it now: the reviewer while its PR is under review. */
  readonly agent: string
  readonly model?: string
  /** Session of the reviewer that is reading its PR. */
  readonly reviewer?: string
  readonly session: string
  readonly branch?: string
  readonly note?: string
  /** Why the worktree of a merged worker is still there. */
  readonly kept?: string
  readonly issue?: number
  readonly issueUrl?: string
  readonly pr?: { readonly number: number; readonly url: string; readonly ci: string }
}
