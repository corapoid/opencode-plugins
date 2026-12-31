import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { bytesOf, type Key, modesOf, pasted } from "../src/keys.ts"

const plain = { arrows: false, paste: false }
const key = (name: string, more: Partial<Key> = {}) => bytesOf({ key: name, ...more }, plain)

test("text goes as it is written, also with Option", () => {
  expect(key("a", { text: "a" })).toBe("a")
  expect(key("a", { text: "ą", alt: true })).toBe("ą")
  expect(key(" ", { text: " " })).toBe(" ")
})

test("Ctrl makes control characters", () => {
  expect(key("c", { ctrl: true })).toBe("\x03")
  expect(key("[", { ctrl: true })).toBe("\x1b")
  expect(key(" ", { ctrl: true })).toBe("\0")
  expect(key("b", { ctrl: true, alt: true })).toBe("\x1b\x02")
  // No program gets this one, so nothing is sent, not even half of it.
  expect(key("ą", { ctrl: true, alt: true })).toBe("")
})

test("keys that move and edit", () => {
  expect(key("Enter")).toBe("\r")
  expect(key("Tab", { shift: true })).toBe("\x1b[Z")
  expect(key("Backspace")).toBe("\x7f")
  expect(key("ArrowUp")).toBe("\x1b[A")
  expect(bytesOf({ key: "ArrowUp" }, { arrows: true, paste: false })).toBe("\x1bOA")
  expect(key("ArrowLeft", { alt: true })).toBe("\x1bb")
  expect(key("ArrowRight", { shift: true })).toBe("\x1b[1;2C")
  expect(key("Delete")).toBe("\x1b[3~")
  expect(key("F5")).toBe("\x1b[15~")
  expect(key("ArrowLeft", { meta: true })).toBe("\x01")
  expect(key("k", { meta: true, text: "k" })).toBe("")
})

test("a pasted text can't end its own mark", () => {
  const modes = modesOf("\x1b[?1;2004h", plain)
  expect(modes).toEqual({ arrows: true, paste: true })
  expect(pasted("a\x1b[201~\nrm b", modes)).toBe("\x1b[200~a\nrm b\x1b[201~")
  expect(modesOf("\x1b[?2004l", modes)).toEqual({ arrows: true, paste: false })
  expect(pasted("a\nb", plain)).toBe("a\rb")
})

/** OpenCode's own engine, which has terminals. */
const engine = process.env.OPENCODE_BIN ?? Bun.which("opencode")!

test("a shell runs in the folder asked for, takes keys, and doesn't read the folder's .env", async () => {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "keys-")))
  writeFileSync(path.join(folder, ".env"), "LEAKED=yes\n")
  const script = path.join(folder, "run.ts")
  const source = path.resolve(import.meta.dir, "../src")
  writeFileSync(script, `
    process.env.XDG_STATE_HOME = "/tmp/" + process.pid
    const { launch, type } = await import(${JSON.stringify(path.join(source, "terminal.ts"))})
    const { command, args, cwd, env } = await launch(${JSON.stringify(folder)})
    let out = ""
    const child = Bun.spawn([command, ...args], { cwd, env: { ...process.env, ...env, SHELL: "/bin/sh", PS1: "> " }, terminal: { cols: 90, rows: 20, data: (_, data) => void (out += Buffer.from(data).toString()) } })
    const name = args.at(-1).split("/").pop()
    const line = (text) => type(name, JSON.stringify([...[...text].map((sign) => ({ key: sign, text: sign })), { key: "Enter" }]))
    await line("pwd; stty size; echo [$LEAKED][$BUN_BE_BUN]")
    await Bun.sleep(300)
    child.terminal.resize(70, 10)
    await Bun.sleep(300)
    await line("stty size; exit 3")
    const code = await child.exited
    await Bun.sleep(50)
    console.log(JSON.stringify({ code, out, socket: args.at(-1) }))
    require("node:fs").rmSync("/tmp/" + process.pid, { recursive: true, force: true })
    process.exit(0)
  `)
  const run = Bun.spawn([engine, script], { cwd: source, env: { ...process.env, BUN_BE_BUN: "1" }, stdout: "pipe", stderr: "inherit" })
  const { code, out, socket } = JSON.parse(await new Response(run.stdout).text())
  expect(out).toContain(folder)
  expect(out).toContain("20 90")
  expect(out).toContain("10 70")
  expect(out).toContain("[][]")
  expect(code).toBe(3)
  expect(existsSync(socket)).toBe(false)
}, 15000)
