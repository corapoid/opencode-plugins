import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import { parse } from "./ini.ts"
import { find, type Place } from "./run.ts"
import type { Account, State, Via } from "./rpc.ts"

/** An account with what the server keeps to itself. */
export interface Known extends Account {
  /** Accounts with the same one log in together. */
  readonly key: string
  /** Changes with the keys of the session. */
  readonly mark: string
  readonly profile: string
  readonly login0?: { readonly program: string; readonly quiet: readonly string[]; readonly asking: readonly string[] }
  /** The credentials file has a copy of an SSO session's keys, as programs that don't know SSO need. */
  readonly hasCopy: boolean
}

export const files = ({ home, env }: Place) => ({
  config: env.AWS_CONFIG_FILE || path.join(home, ".aws/config"),
  credentials: env.AWS_SHARED_CREDENTIALS_FILE || path.join(home, ".aws/credentials"),
  saml: env.SAML2AWS_CONFIGFILE || path.join(home, ".saml2aws"),
  tokens: path.join(home, ".aws/sso/cache"),
})

const read = (file: string) => {
  try {
    return readFileSync(file, "utf8")
  } catch {
    return ""
  }
}
const sha1 = (text: string) => createHash("sha1").update(text).digest("hex")

/** Milliseconds, from the ways the tools write a time. */
export function timeOf(text: unknown): number | undefined {
  if (typeof text !== "string" || !text) return
  const at = Date.parse(text.replace(/UTC$/, "Z"))
  return Number.isNaN(at) ? undefined : at
}

const roleOf = (arn = "") => {
  const [, number, role] = /^arn:aws[^:]*:(?:iam|sts)::(\d{12}):(?:assumed-)?role\/(.+)$/.exec(arn) ?? []
  return number ? { number, role: arn.includes(":assumed-role/") ? role!.split("/")[0]! : role!.split("/").pop()! } : {}
}

/** Reads the profiles of AWS CLI and the accounts of saml2aws. Asks nobody and runs nothing. */
export function readAccounts(place: Place, now = Date.now()): Known[] {
  const where = files(place)
  const config = parse(read(where.config))
  const credentials = parse(read(where.credentials))
  const profiles = new Map<string, Record<string, string>>()
  for (const [name, values] of config) {
    if (name === "default") profiles.set(name, values)
    else if (/^profile\s/.test(name)) profiles.set(name.replace(/^profile\s+/, "").replace(/^(["'])(.*)\1$/, "$2"), values)
  }
  /** By the profile it writes to. */
  const saml = new Map<string, Record<string, string> & { idp: string }>()
  for (const [idp, values] of parse(read(where.saml))) if (values.aws_profile && !saml.has(values.aws_profile)) saml.set(values.aws_profile, { ...values, idp } as any)
  for (const name of [...saml.keys(), ...credentials.keys()]) if (!profiles.has(name)) profiles.set(name, {})

  const known = new Map<string, Known>()
  const visit = (name: string, from: readonly string[] = []): Known | undefined => {
    const done = known.get(name)
    if (done) return done
    const profile = profiles.get(name)
    if (!profile || from.includes(name)) return
    const account = describe(name, profile, (source) => visit(source, [...from, name]))
    known.set(name, account)
    return account
  }

  /** The state of the keys in the credentials file. */
  const stored = (name: string): { state: State; until?: number; mark: string } => {
    const keys = credentials.get(name) ?? {}
    const mark = sha1(JSON.stringify(keys))
    if (!keys.aws_access_key_id) return { state: "none", mark }
    if (!keys.aws_session_token) return { state: "permanent", mark }
    const until = timeOf(keys.x_security_token_expires ?? keys.aws_expiration)
    return { state: until === undefined ? "unknown" : until > now ? "active" : "expired", until, mark }
  }

  const describe = (name: string, profile: Record<string, string>, source: (name: string) => Known | undefined): Known => {
    const base = { id: name, profile: name, key: `profile:${name}`, hasCopy: false }
    const keys = credentials.get(name) ?? {}
    const login = (tool: string, quiet: string[], asking: string[]) => {
      const program = find(place, tool)
      return program ? { can: true, command: [program, ...asking], login0: { program, quiet, asking } } : { can: false, lacks: tool }
    }

    if (profile.sso_session || profile.sso_start_url) {
      const session = profile.sso_session
      let token: any = {}
      try {
        token = JSON.parse(read(path.join(where.tokens, `${sha1(session ?? profile.sso_start_url!)}.json`)))
      } catch {
        // Never logged in.
      }
      const until = token.accessToken ? timeOf(token.expiresAt) : undefined
      const renews = Boolean(token.refreshToken) && (timeOf(token.registrationExpiresAt) ?? 0) > now
      const copy = stored(name)
      const args = ["sso", "login", ...(session ? ["--sso-session", session] : ["--profile", name])]
      return {
        ...base, ...login("aws", args, args), via: "sso", key: `sso:${session ?? profile.sso_start_url}`,
        ...(session && session !== name ? { through: session } : {}),
        number: profile.sso_account_id, role: profile.sso_role_name,
        state: until === undefined ? "none" : until > now ? "active" : "expired", until, renews,
        mark: sha1(String(token.accessToken)), hasCopy: Boolean(keys.aws_session_token), copied: keys.aws_session_token ? copy.until : undefined,
      }
    }

    const idp = saml.get(name)
    const arn = idp?.role_arn || profile.azure_default_role_arn || profile.role_arn || keys.x_principal_arn
    if (idp) {
      const args = ["login", "--idp-account", idp.idp, "--profile", name, "--force"]
      return { ...base, ...login("saml2aws", [...args, "--skip-prompt"], args), ...stored(name), ...roleOf(arn), via: "saml" }
    }
    if (profile.azure_tenant_id) {
      const args = ["--profile", name, "--force-refresh"]
      return { ...base, ...login("aws-azure-login", [...args, "--no-prompt"], args), ...stored(name), ...roleOf(arn), via: "azure" }
    }
    const other = profile.role_arn && profile.source_profile && profile.source_profile !== name ? source(profile.source_profile) : undefined
    if (other) {
      const { state, until, renews, can, lacks, command, login0, key, mark } = other
      return { ...base, state, until, renews, can, lacks, command, login0, key, mark, via: "source", through: other.id, ...roleOf(arn) }
    }
    const own = stored(name)
    const via: Via = profile.credential_process ? "process" : own.state === "none" ? "none" : "keys"
    return { ...base, ...own, state: own.state === "none" && profile.credential_process ? "unknown" : own.state, ...roleOf(arn), via, can: false }
  }

  for (const name of profiles.keys()) visit(name)
  // In the order of the files, and those that can't be used last.
  const list = [...profiles.keys()].map((name) => known.get(name)!)
  const idle = (item: Known) => !item.can && item.state === "none"
  return [...list.filter((item) => !idle(item)), ...list.filter(idle)]
}
