import { chmodSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs"
import { files, readAccounts, timeOf, type Known } from "./accounts.ts"
import { change } from "./ini.ts"
import type { Account, Failure, Login } from "./rpc.ts"
import { find, run, type Place, type Ran } from "./run.ts"

/** How long a login may take, in seconds: the user has to find a browser or a phone. */
const LOGIN = { sso: 600, other: 180 }

interface Job {
  login: Login
  readonly stop: AbortController
}

/** Pages of AWS only, as the link comes from what a program printed. */
const pageIn = (text: string) =>
  text.match(/https:\/\/[^\s"'<>]+/g)?.find((url) => {
    try {
      return /(^|\.)(amazonaws\.com|awsapps\.com|aws\.amazon\.com|aws|amazonaws\.com\.cn)$/.test(new URL(url).hostname)
    } catch {
      return false
    }
  })

export function failureIn({ late, tail, code }: Ran): Failure {
  if (late) return "timeout"
  if (/verification code|mfa code|one-time|\bEOF\b/i.test(tail)) return "code"
  if (/password|username|valid SAML assertion|keychain|credentials? (?:not|required)|--no-prompt/i.test(tail)) return "password"
  return code === null && /ENOENT/.test(tail) ? "missing" : "failed"
}

export function makeAws(place: Place) {
  const jobs = new Map<string, Job>()
  /** By a session's mark: whether AWS took it. */
  const checked = new Map<string, boolean>()
  const listeners = new Set<() => void>()
  const tell = () => listeners.forEach((listener) => listener())
  /** One at a time: each asks the same phone. */
  let line: Promise<unknown> = Promise.resolve()

  const isBusy = (key: string) => ["waiting", "running"].includes(jobs.get(key)?.login.state ?? "")

  function list(): { accounts: Account[] } {
    // An answer of the server may not have a setting without a value.
    return JSON.parse(JSON.stringify({
      accounts: readAccounts(place).map((item) => {
        const { key, mark, profile, login0, hasCopy, ...account } = item
        const works = checked.get(`${profile}:${mark}`)
        const login = jobs.get(key)?.login
        return {
          ...account,
          ...(works === undefined ? {} : { checked: works }),
          ...(works === false && account.state === "active" ? { state: "expired" as const, until: undefined } : {}),
          ...(login ? { login } : {}),
        }
      }),
    }))
  }

  const isActive = (key: string) => readAccounts(place).some((item) => item.key === key && item.state === "active")

  async function ask(item: Known) {
    const program = find(place, "aws")
    if (!program) return
    const { code, late } = await run(place, program, ["sts", "get-caller-identity", "--profile", item.profile, "--output", "json"], { seconds: 25 })
    // Without an answer nothing is known.
    if (late) return
    // The CLI may have prolonged the session, and so have changed its mark.
    const now = readAccounts(place).find((other) => other.id === item.id)
    if (now) checked.set(`${now.profile}:${now.mark}`, code === 0)
    return code === 0
  }

  /** Puts the keys of an SSO session where programs that don't know SSO look, if they were there before. */
  async function copyKeys(item: Known) {
    const program = find(place, "aws")
    if (!program || !item.hasCopy) return
    const { code, stdout } = await run(place, program, ["configure", "export-credentials", "--profile", item.profile, "--format", "process"], { seconds: 30 })
    if (code !== 0) return
    let keys: any
    try {
      keys = JSON.parse(stdout)
    } catch {
      return
    }
    const values = [keys.AccessKeyId, keys.SecretAccessKey, keys.SessionToken]
    if (!values.every((value) => typeof value === "string" && /^\S+$/.test(value))) return
    const until = timeOf(keys.Expiration)
    const file = realpathSync(files(place).credentials)
    const text = change(readFileSync(file, "utf8"), item.profile, {
      aws_access_key_id: values[0], aws_secret_access_key: values[1], aws_session_token: values[2],
      ...(until === undefined ? {} : { x_security_token_expires: new Date(until).toISOString() }),
    })
    // Whole or not at all, and never readable by others.
    const next = `${file}.${process.pid}.new`
    writeFileSync(next, text, { mode: 0o600 })
    chmodSync(next, 0o600)
    renameSync(next, file)
  }

  const copyAll = async (key: string) => {
    for (const item of readAccounts(place)) if (item.key === key && item.via === "sso") await copyKeys(item)
  }

  async function work(item: Known, job: Job) {
    const { signal } = job.stop
    const sso = item.key.startsWith("sso:")
    const set = (login: Login) => {
      if (signal.aborted || jobs.get(item.key) !== job || JSON.stringify(login) === JSON.stringify(job.login)) return
      job.login = login
      tell()
    }
    if (signal.aborted) return
    set({ state: "running" })
    // A session that has ended may only need to be used.
    if (sso && item.state === "expired" && item.renews && (await ask(item)) && isActive(item.key)) {
      if (!signal.aborted) await copyAll(item.key)
      return
    }
    if (signal.aborted) return
    const { program, quiet } = item.login0!
    const ran = await run(place, program, quiet, {
      seconds: sso ? LOGIN.sso : LOGIN.other,
      signal,
      onText: (text) => {
        const number = /Entropy is:\s*(\d+)/i.exec(text)?.[1]
        const approve = /approval required|authenticator app|open your .*app/i.test(text)
        const url = sso ? pageIn(text) : undefined
        set({ state: "running", ...(approve ? { approve } : {}), ...(number ? { number } : {}), ...(url ? { url } : {}) })
      },
    })
    if (signal.aborted) return
    if (ran.code !== 0) return set({ state: "failed", failure: failureIn(ran), output: ran.tail.replace(/(https?:\/\/[^\s?]+)\?\S+/g, "$1").trim().slice(-600) })
    if (sso) await copyAll(item.key)
  }

  function login(id: string) {
    const item = readAccounts(place).find((other) => other.id === id)
    if (item?.login0 && !isBusy(item.key)) {
      const job: Job = { login: { state: "waiting" }, stop: new AbortController() }
      jobs.set(item.key, job)
      const go = async () => {
        try {
          await work(item, job)
        } catch (error) {
          if (!job.stop.signal.aborted) job.login = { state: "failed", failure: "failed", output: String((error as Error)?.message ?? error).slice(0, 300) }
        }
        if (jobs.get(item.key) === job && job.login.state !== "failed") jobs.delete(item.key)
        tell()
      }
      if (item.key.startsWith("sso:")) void go()
      else line = line.then(go)
      tell()
    }
    return list()
  }

  /** Stops a login, or forgets one that failed. */
  function cancel(id: string) {
    const item = readAccounts(place).find((other) => other.id === id)
    const job = item && jobs.get(item.key)
    if (job) {
      jobs.delete(item.key)
      job.stop.abort()
      tell()
    }
    return list()
  }

  async function copy(id: string) {
    const item = readAccounts(place).find((other) => other.id === id)
    if (item?.state === "active") await copyAll(item.key)
    return list()
  }

  async function check() {
    const some = readAccounts(place).filter((item) => ["active", "unknown", "permanent"].includes(item.state) || (item.state === "expired" && item.renews))
    // Not all at once, as each starts a program.
    await Promise.all([0, 1, 2].map(async (first) => {
      for (let at = first; at < some.length; at += 3) await ask(some[at]!)
    }))
    return list()
  }

  return { list, login, cancel, copy, check, listen: (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener)) }
}
