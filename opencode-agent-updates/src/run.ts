import { spawn } from "node:child_process"
import { accessSync, constants, realpathSync, statSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"

let only: readonly string[] | undefined
/** For tests: looks for programs in these folders alone. */
export const lookOnlyIn = (list: readonly string[]) => void (only = list)

/** The service of OpenCode may have a shorter PATH than a terminal. */
const folders = () => only ?? [
  ...new Set([...(process.env.PATH ?? "").split(path.delimiter), ...[".local/bin", ".claude/local", ".bun/bin", ".opencode/bin"].map((folder) => path.join(homedir(), folder)), "/opt/homebrew/bin", "/usr/local/bin"].filter(path.isAbsolute)),
]

/** Where a program is, and the file its links lead to. */
export function find(name: string): { file: string; real: string } | undefined {
  for (const folder of folders()) {
    const file = path.join(folder, name)
    try {
      accessSync(file, constants.X_OK)
      if (statSync(file).isFile()) return { file, real: realpathSync(file) }
    } catch {
      // Not in this folder.
    }
  }
}

export interface Ran {
  /** Null when it was stopped or could not start. */
  readonly code: number | null
  readonly stdout: string
  /** The end of all it printed. */
  readonly tail: string
}

/** Runs a program without a shell and without anyone to answer its questions. */
export const run = (file: string, args: readonly string[], seconds: number, env: NodeJS.ProcessEnv = {}) =>
  new Promise<Ran>((resolve) => {
    const child = spawn(file, args, { stdio: ["ignore", "pipe", "pipe"], cwd: homedir(), env: { ...process.env, PATH: folders().join(path.delimiter), NO_COLOR: "1", ...env } })
    let stdout = ""
    let tail = ""
    const timer = setTimeout(() => child.kill(), seconds * 1000)
    const end = (code: number | null) => {
      clearTimeout(timer)
      resolve({ code, stdout, tail: tail.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").trim() })
    }
    child.stdout.setEncoding("utf8").on("data", (text: string) => {
      stdout += text
      tail = (tail + text).slice(-2000)
    })
    child.stderr.setEncoding("utf8").on("data", (text: string) => (tail = (tail + text).slice(-2000)))
    child.on("error", (error) => {
      tail += error.message
      end(null)
    })
    child.on("close", end)
  })
