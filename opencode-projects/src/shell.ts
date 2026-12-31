import { rmSync, writeSync } from "node:fs"
import { bytesOf, modesOf, pasted } from "./keys.ts"

/**
 * Runs in a terminal of its own, not in the server: the user's shell, which also gets the keys that come through a
 * socket. OpenCode Desktop hands the keyboard only to a terminal of the session on screen, and this one is of none.
 */
const [, , cwd, file] = process.argv as [string, string, string, string]
const env: Record<string, string | undefined> = { ...process.env }
delete env.BUN_BE_BUN
// Without one, programs show letters beyond ASCII as bytes.
if (!env.LANG && !env.LC_ALL && !env.LC_CTYPE) env.LANG = "C.UTF-8"

let modes = { arrows: false, paste: false }
/** The end of the output so far, as a sequence may come in two parts. */
let tail = ""

/** Waits when the terminal is behind, and the shell with it. */
function show(data: Uint8Array) {
  for (let from = 0; from < data.length; ) {
    try {
      from += writeSync(1, data, from)
    } catch (error) {
      if ((error as { code?: string }).code !== "EAGAIN") return
      Bun.sleepSync(2)
    }
  }
  const text = tail + Buffer.from(data).toString("latin1")
  modes = modesOf(text, modes)
  tail = text.slice(-24)
}

const [cols, rows] = process.stdout.getWindowSize()
const shell = Bun.spawn([process.env.SHELL || "/bin/sh"], { cwd, env, terminal: { cols, rows, data: (_terminal: unknown, data: Uint8Array) => show(data) } } as any) as any
const terminal = shell.terminal as { write(data: string | Uint8Array): void; resize(cols: number, rows: number): void }

process.stdin.setRawMode(true)
process.stdin.on("data", (data) => terminal.write(data))
process.on("SIGWINCH", () => terminal.resize(...process.stdout.getWindowSize()))

process.umask(0o077)
const server = Bun.listen<{ rest: string }>({
  unix: file,
  socket: {
    open: (socket) => void (socket.data = { rest: "" }),
    data(socket, data) {
      const lines = (socket.data.rest + Buffer.from(data).toString("latin1")).split("\n")
      socket.data.rest = lines.pop()!
      for (const line of lines) {
        const input = JSON.parse(Buffer.from(line, "latin1").toString())
        terminal.write(typeof input.paste === "string" ? pasted(input.paste, modes) : bytesOf(input, modes))
      }
    },
  },
})

const end = (code: number) => {
  server.stop(true)
  rmSync(file, { force: true })
  process.exit(code)
}
for (const signal of ["SIGHUP", "SIGTERM"] as const)
  process.on(signal, () => {
    shell.kill("SIGHUP")
    setTimeout(() => end(129), 1000)
  })
end(await shell.exited)
