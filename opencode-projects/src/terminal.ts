import { randomBytes } from "node:crypto"
import { mkdir, stat } from "node:fs/promises"
import { connect, type Socket } from "node:net"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { Refusal } from "./project.ts"

/** A socket's path has room for about a hundred signs. */
const FOLDERS = [path.join(process.env.XDG_STATE_HOME || path.join(homedir(), ".local/state"), "opencode-projects"), path.join(tmpdir(), "opencode-projects")]
const folder = () => FOLDERS.find((item) => item.length < 90) ?? FOLDERS[1]!
const NAME = /^[0-9a-f]{12}$/

const open = new Map<string, Promise<Socket>>()

/** The program for a new terminal: OpenCode's own engine with the shell in `shell.ts`. Its last argument is its name. */
export async function launch(wanted: string) {
  if (process.platform === "win32" || typeof (globalThis as any).Bun?.Terminal !== "function") throw new Refusal("unsupported", "This system cannot host a terminal here")
  await mkdir(folder(), { recursive: true, mode: 0o700 })
  const there = wanted && (await stat(wanted).then((info) => info.isDirectory(), () => false))
  const program = fileURLToPath(new URL("./shell.ts", import.meta.url))
  // The engine reads `.env` and `bunfig.toml` where it starts, so it doesn't start in the user's folder.
  return {
    command: process.execPath,
    args: [program, there ? wanted : homedir(), path.join(folder(), randomBytes(6).toString("hex"))],
    cwd: path.dirname(program),
    env: { BUN_BE_BUN: "1" },
  }
}

function reach(name: string): Promise<Socket> {
  const known = open.get(name)
  if (known) return known
  const next = (async () => {
    // A shell that just started doesn't listen yet.
    for (let tries = 0; ; tries++) {
      try {
        const socket = await new Promise<Socket>((resolve, reject) => {
          const made = connect(path.join(folder(), name), () => resolve(made))
          made.once("error", reject)
        })
        socket.on("error", () => {})
        socket.once("close", () => open.delete(name))
        return socket
      } catch {
        if (tries === 40) throw new Refusal("gone", "The terminal has ended")
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    }
  })()
  open.set(name, next)
  next.catch(() => open.delete(name))
  return next
}

/** Types into a terminal: keys and pasted texts, as `keys.ts` knows them. */
export async function type(name: string, input: string) {
  const items = JSON.parse(input)
  if (!NAME.test(name) || !Array.isArray(items)) throw new Refusal("gone", "The terminal has ended")
  const socket = await reach(name)
  socket.write(items.map((item) => `${JSON.stringify(item)}\n`).join(""))
}
