import { spawn } from "node:child_process"
import { accessSync, constants, statSync } from "node:fs"
import path from "node:path"

export interface Place {
  readonly home: string
  /** For tests: looks for programs in these folders alone. */
  readonly folders?: readonly string[]
  readonly env: NodeJS.ProcessEnv
}

/** The service of OpenCode may have a shorter PATH than a terminal. */
const folders = ({ home, folders, env }: Place) => folders ?? [
  ...new Set([...(env.PATH ?? "").split(path.delimiter), path.join(home, ".local/bin"), path.join(home, "bin"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].filter(path.isAbsolute)),
]

export function find(place: Place, name: string): string | undefined {
  for (const folder of folders(place)) {
    const file = path.join(folder, name)
    try {
      accessSync(file, constants.X_OK)
      if (statSync(file).isFile()) return file
    } catch {
      // Not in this folder.
    }
  }
}

/** Keys and a profile from the environment would win over the ones a program is asked for. */
const LEFT_OUT = ["AWS_PROFILE", "AWS_DEFAULT_PROFILE", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_SECURITY_TOKEN", "AWS_CREDENTIAL_EXPIRATION"]

export interface Ran {
  /** Null when it was stopped or could not start. */
  readonly code: number | null
  readonly stdout: string
  /** The end of all it printed. */
  readonly tail: string
  readonly late: boolean
}

export interface Options {
  readonly seconds: number
  /** Gets all that was printed so far, each time there is more. */
  readonly onText?: (text: string) => void
  readonly signal?: AbortSignal
}

/** Runs a program without a shell and without anyone to answer its questions. */
export const run = (place: Place, file: string, args: readonly string[], { seconds, onText, signal }: Options) =>
  new Promise<Ran>((resolve) => {
    const env: NodeJS.ProcessEnv = { ...place.env, HOME: place.home, PATH: folders(place).join(path.delimiter), AWS_PAGER: "", NO_COLOR: "1" }
    for (const name of LEFT_OUT) delete env[name]
    const child = spawn(file, args, { stdio: ["ignore", "pipe", "pipe"], cwd: place.home, env })
    let stdout = ""
    let all = ""
    let late = false
    const stop = () => {
      child.kill()
      // A program may take its time, or wait for one it started.
      setTimeout(() => child.kill("SIGKILL"), 2000).unref()
    }
    const timer = setTimeout(() => {
      late = true
      stop()
    }, seconds * 1000)
    signal?.addEventListener("abort", stop, { once: true })
    if (signal?.aborted) stop()
    const end = (code: number | null) => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", stop)
      resolve({ code, stdout, tail: all.slice(-2000), late })
    }
    const read = (text: string) => {
      all = (all + text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")).slice(-20_000)
      onText?.(all)
    }
    child.stdout.setEncoding("utf8").on("data", (text: string) => {
      stdout += text
      read(text)
    })
    child.stderr.setEncoding("utf8").on("data", read)
    child.on("error", (error) => {
      all += error.message
      end(null)
    })
    // Not `close`, which waits for the browser when the program started it.
    child.on("exit", (code) => setTimeout(() => end(code), 50))
  })
