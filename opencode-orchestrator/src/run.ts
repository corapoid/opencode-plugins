import { spawn } from "node:child_process"
import { Refusal } from "./refusal.ts"

export type Run = (command: readonly string[], options: { readonly cwd: string; readonly stdin?: string }) => Promise<string>

const TIMEOUT = 60_000

/** Runs a program without a shell and returns its stdout. Rejects with stderr when it fails. */
export const run: Run = (command, options) =>
  new Promise((resolve, reject) => {
    const child = spawn(command[0]!, command.slice(1), {
      cwd: options.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      timeout: TIMEOUT,
      // Never stop at a login or credential prompt nobody can see.
      env: { ...process.env, GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0" },
    })
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on("data", (chunk) => out.push(chunk))
    child.stderr.on("data", (chunk) => err.push(chunk))
    child.stdin.on("error", () => {})
    child.on("error", (error: NodeJS.ErrnoException) =>
      reject(
        error.code === "ENOENT"
          ? new Refusal("program", `"${command[0]}" was not found. Install it, or start OpenCode where it is on the PATH.`, { name: command[0]! })
          : error,
      ),
    )
    child.on("close", (code, signal) => {
      if (code === 0) return resolve(Buffer.concat(out).toString("utf8").trim())
      const detail = Buffer.concat(err).toString("utf8").trim() || (signal ? `stopped by ${signal}` : `exit code ${code}`)
      reject(new Error(`${command.slice(0, 3).join(" ")}: ${detail}`))
    })
    child.stdin.end(options.stdin ?? "")
  })
