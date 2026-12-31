import { Rpc } from "@opencode/plugin/rpc"

export interface Account {
  readonly host: string
  readonly login: string
  readonly name?: string
  readonly avatar?: string
  readonly active: boolean
  /** Its sign-in works. */
  readonly ok: boolean
  /** The environment variable the server takes its token from. Such an account can't be switched away from. */
  readonly fixedBy?: string
}

/** Everything a method throws arrives as this: OpenCode keeps the message of any other error to itself. */
const errors = { refused: { type: "object" } } as const
const accounts = { type: "object", properties: { accounts: { type: "array", items: { type: "object" } } }, required: ["accounts"] } as const

export const GitHubAccount = Rpc.define({
  id: "opencode-github-account",
  methods: {
    list: { input: { type: "object", additionalProperties: false }, output: accounts, errors },
    switch: {
      input: {
        type: "object",
        properties: { host: { type: "string" }, login: { type: "string" } },
        required: ["host", "login"],
        additionalProperties: false,
      },
      output: accounts,
      errors,
    },
  },
  events: {
    /** The active account changed, here or in a terminal. */
    changed: { schema: { type: "object", additionalProperties: false } },
  },
})
