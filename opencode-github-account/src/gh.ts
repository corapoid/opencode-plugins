import { execFile } from "node:child_process"
import { homedir } from "node:os"
import path from "node:path"
import type { Account } from "./rpc.ts"

/** A reason the app can say in the user's language: it has `error.<code>` in its catalogs. */
export class Refusal extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

export type Run = (args: readonly string[]) => Promise<string>

export const makeRun =
  (gh: string): Run =>
  (args) =>
    new Promise((resolve, reject) =>
      execFile(gh, args, { timeout: 30_000, env: { ...process.env, GH_PROMPT_DISABLED: "1" } }, (error, stdout, stderr) => {
        if (!error) return resolve(stdout)
        if (error.code === "ENOENT") return reject(new Refusal("no_gh", `"${gh}" was not found`))
        if (stderr.includes("unknown flag: --json")) return reject(new Refusal("old_gh", "GitHub CLI is too old"))
        reject(new Error(stderr.trim() || error.message))
      }),
    )

/** The file in which GitHub CLI keeps who is active, by its own rules for finding it. */
export function hostsFile(env: NodeJS.ProcessEnv = process.env) {
  if (env.GH_CONFIG_DIR) return path.join(env.GH_CONFIG_DIR, "hosts.yml")
  if (env.XDG_CONFIG_HOME) return path.join(env.XDG_CONFIG_HOME, "gh/hosts.yml")
  if (process.platform === "win32" && env.AppData) return path.join(env.AppData, "GitHub CLI/hosts.yml")
  return path.join(env.HOME ?? homedir(), ".config/gh/hosts.yml")
}

type Profile = Pick<Account, "name" | "avatar">

/** Never asks for tokens: GitHub CLI keeps them, and leaves them out of what it prints here. */
export function makeAccounts(run: Run) {
  const profiles = new Map<string, Profile>()

  const profile = async (account: Account): Promise<Profile> => {
    const key = `${account.host}/${account.login}`
    const known = profiles.get(key)
    if (known) return known
    try {
      // Asked as the active account, which can always read itself.
      const route = account.active ? "user" : `users/${encodeURIComponent(account.login)}`
      const data = JSON.parse(await run(["api", "--hostname", account.host, route]))
      const found = { ...(data.name ? { name: data.name as string } : {}), ...(data.avatar_url ? { avatar: data.avatar_url as string } : {}) }
      profiles.set(key, found)
      return found
    } catch {
      return {}
    }
  }

  const read = async (): Promise<Account[]> => {
    const { hosts } = JSON.parse(await run(["auth", "status", "--json", "hosts"])) as { hosts: Record<string, any[]> }
    return Object.values(hosts ?? {})
      .flat()
      .map((item) => ({
        host: item.host,
        login: item.login ?? "",
        active: item.active === true,
        ok: item.state === "success",
        ...(/^[A-Z_]+$/.test(item.tokenSource ?? "") ? { fixedBy: item.tokenSource as string } : {}),
      }))
  }

  let reading: Promise<Account[]> | undefined
  /** Calls that come together share one answer, as each reading checks every account with GitHub. */
  const list = () =>
    (reading ??= read()
      .then((all) =>
        Promise.all(
          all.map(async (account) => {
            const works = all.some((other) => other.host === account.host && other.active && other.ok)
            return works && account.login ? { ...account, ...(await profile(account)) } : account
          }),
        ),
      )
      .finally(() => (reading = undefined)))

  const change = async (host: string, login: string) => {
    const all = await read()
    const target = all.find((account) => account.host === host && account.login === login)
    if (!target) throw new Refusal("unknown", `${login} is not signed in to ${host}`)
    if (all.some((account) => account.host === host && account.active && account.fixedBy)) throw new Refusal("fixed", "The account comes from an environment variable")
    if (!target.active) await run(["auth", "switch", "--hostname", host, "--user", login])
    // A reading that began before the switch would still show the old account.
    await reading?.catch(() => {})
    return list()
  }

  return { list, switch: change }
}
