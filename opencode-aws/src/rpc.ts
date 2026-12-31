import { Rpc } from "@opencode/plugin/rpc"

/** What gives an account its session. `source` is another profile, whose role this one takes on. */
export type Via = "sso" | "saml" | "azure" | "source" | "process" | "keys" | "none"

/** `unknown` sessions tell no end, and only AWS knows if they work. `permanent` keys have none. */
export type State = "active" | "expired" | "none" | "unknown" | "permanent"

/** Why a login failed. `password` and `code` are asked for in a terminal only. */
export type Failure = "password" | "code" | "timeout" | "missing" | "failed"

export interface Login {
  readonly state: "waiting" | "running" | "failed"
  /** It waits for the user to approve it on a phone, with this number where there is one. */
  readonly approve?: boolean
  readonly number?: string
  /** The page to log in on, for when the browser didn't open. */
  readonly url?: string
  readonly failure?: Failure
  /** The end of what a failed login printed. */
  readonly output?: string
}

/** One profile. Has no keys and no tokens. */
export interface Account {
  readonly id: string
  readonly via: Via
  /** The number of the account in AWS, and the role in it. */
  readonly number?: string
  readonly role?: string
  /** The SSO session or the profile that logs in for this one. */
  readonly through?: string
  readonly state: State
  /** The end of the session, in milliseconds. */
  readonly until?: number
  /** AWS CLI prolongs the session by itself as long as it is used. */
  readonly renews?: boolean
  /** The end of the keys copied to the credentials file, for programs that don't know SSO. */
  readonly copied?: number
  /** Whether AWS took the keys when last asked, for as long as they are the same. */
  readonly checked?: boolean
  /** A login is possible from here. */
  readonly can: boolean
  /** The program a login needs and this machine doesn't have. */
  readonly lacks?: string
  /** What logs in when run in a terminal: a program and its arguments. */
  readonly command?: readonly string[]
  readonly login?: Login
}

const object = { type: "object" } as const
const nothing = { type: "object", additionalProperties: false } as const
const one = { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false } as const
const accounts = { type: "object", properties: { accounts: { type: "array", items: object } }, required: ["accounts"] } as const

export const AwsRpc = Rpc.define({
  id: "opencode-aws",
  methods: {
    /** Reads files only. Asks AWS nothing. */
    list: { input: nothing, output: accounts },
    /** Starts and returns. `list` tells how it goes. */
    login: { input: one, output: accounts },
    cancel: { input: one, output: accounts },
    /** Copies the keys of a working SSO session to the credentials file again. */
    copy: { input: one, output: accounts },
    /** Asks AWS whether the sessions work. */
    check: { input: nothing, output: accounts },
  },
  events: {
    /** A login went on or ended. */
    changed: { schema: nothing },
  },
})
