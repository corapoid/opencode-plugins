import { spawn } from "node:child_process"
import { homedir } from "node:os"
import path from "node:path"

const places = [".local/bin", ".claude/local", ".bun/bin"].map((folder) => path.join(homedir(), folder)).concat("/opt/homebrew/bin", "/usr/local/bin")

/**
 * Talks JSON lines with a program: sends `lines`, and resolves with what `read` makes of an answer as soon as it makes
 * something. The program is stopped then, or after 20 seconds.
 */
export function converse<T>(command: string, args: string[], lines: unknown[], read: (message: any) => T | undefined, env: NodeJS.ProcessEnv = {}): Promise<T | "missing" | undefined> {
  return new Promise((resolve) => {
    // The service of OpenCode may have a shorter PATH than a terminal.
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "ignore"], cwd: homedir(), env: { ...process.env, PATH: [process.env.PATH, ...places].filter(Boolean).join(path.delimiter), ...env } })
    const end = (value: T | "missing" | undefined) => {
      clearTimeout(timer)
      child.kill()
      resolve(value)
    }
    const timer = setTimeout(() => end(undefined), 20_000)
    let rest = ""
    child.on("error", (error: NodeJS.ErrnoException) => end(error.code === "ENOENT" ? "missing" : undefined))
    child.on("exit", () => end(undefined))
    child.stdin.on("error", () => {})
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      const parts = (rest + chunk).split("\n")
      rest = parts.pop()!
      for (const part of parts) {
        try {
          const value = read(JSON.parse(part))
          if (value !== undefined) return end(value)
        } catch {
          // A line that isn't JSON is no answer.
        }
      }
    })
    for (const line of lines) child.stdin.write(`${JSON.stringify(line)}\n`)
  })
}
