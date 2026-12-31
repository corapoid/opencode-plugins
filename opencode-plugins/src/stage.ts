import { spawn } from "node:child_process"
import { createWriteStream, existsSync } from "node:fs"
import { cp, lstat, mkdir, readdir, readlink, rm, stat } from "node:fs/promises"
import path from "node:path"
import { Refusal } from "./refusal.ts"
import type { Source } from "./source.ts"

export const LIMIT = { bytes: 200 * 1024 * 1024, files: 20_000, seconds: 90 }
const JUNK = new Set(["__MACOSX", ".DS_Store"])

/** Runs a program without a shell, and tells what it wrote. */
export function run(program: string, args: string[], options: { cwd?: string; env?: Record<string, string>; seconds?: number } = {}) {
  return new Promise<{ code: number | null; output: string; missing: boolean; late: boolean }>((resolve) => {
    let output = ""
    let late = false
    const child = spawn(program, args, { cwd: options.cwd, env: { ...process.env, ...options.env }, stdio: ["ignore", "pipe", "pipe"] })
    const timer = setTimeout(() => {
      late = true
      child.kill("SIGKILL")
    }, (options.seconds ?? LIMIT.seconds) * 1000)
    const take = (chunk: Buffer) => void (output = (output + chunk).slice(-4000))
    child.stdout.on("data", take)
    child.stderr.on("data", take)
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      resolve({ code: null, output: String(error), missing: error.code === "ENOENT", late })
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      resolve({ code, output, missing: false, late })
    })
  })
}

/** Brings the files into an empty folder and runs nothing of theirs. Returns the folder that holds them. */
export async function fetchInto(source: Source, folder: string, note: (commit: string) => void = () => {}): Promise<string> {
  await mkdir(folder, { recursive: true })
  if (source.type === "git") {
    await clone(source, folder)
    note((await run("git", ["rev-parse", "HEAD"], { cwd: folder })).output.trim())
  }
  else if (source.type === "npm") await registry(source.spec, folder)
  else if (source.type === "archive") {
    const file = `${folder}.download`
    try {
      await download(source.url, file)
      await unpack(file, folder)
    } finally {
      await rm(file, { force: true })
    }
  } else {
    const info = await stat(source.path).catch(() => undefined)
    if (!info) throw new Refusal("missing", source.path)
    if (info.isFile()) await unpack(source.path, folder)
    else {
      await measure(source.path)
      await cp(source.path, folder, { recursive: true, verbatimSymlinks: true, filter: (item) => item === source.path || !SKIPPED.has(path.basename(item)) })
    }
  }
  await rm(path.join(folder, ".git"), { recursive: true, force: true })
  await measure(folder)
  const top = source.type === "git" && source.folder ? path.join(folder, source.folder) : await unwrap(folder)
  if (!existsSync(top)) throw new Refusal("missing", source.type === "git" ? source.folder : "")
  return top
}

/** Not part of a plugin, or got anew. */
const SKIPPED = new Set([".git", "node_modules"])

/** It may not ask for a password, which nobody would see. */
export const SILENT = {
  args: ["-c", "core.hooksPath=/dev/null", "-c", "protocol.ext.allow=never"],
  env: { GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "true", GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o ConnectTimeout=15" },
}

async function clone(source: Extract<Source, { type: "git" }>, folder: string) {
  const args = [...SILENT.args, "clone", "--quiet", "--depth", "1", "--single-branch", ...(source.ref ? ["--branch", source.ref] : []), "--", source.url, folder]
  const result = await run("git", args, { env: SILENT.env })
  if (result.missing) throw new Refusal("no_git")
  if (result.late) throw new Refusal("timeout")
  if (result.code !== 0) throw new Refusal("unreachable", lastLine(result.output))
}

async function registry(spec: string, folder: string) {
  const result = await run("npm", ["pack", "--ignore-scripts", "--silent", "--pack-destination", folder, "--", spec], { cwd: folder })
  if (result.missing) throw new Refusal("no_npm")
  if (result.late) throw new Refusal("timeout")
  const file = (await readdir(folder)).find((name) => name.endsWith(".tgz"))
  if (result.code !== 0 || !file) throw new Refusal("unreachable", lastLine(result.output) || spec)
  await unpack(path.join(folder, file), folder)
  await rm(path.join(folder, file))
}

async function download(url: string, file: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(LIMIT.seconds * 1000) }).catch((error) => {
    throw new Refusal(error?.name === "TimeoutError" ? "timeout" : "unreachable", new URL(url).host)
  })
  if (!response.ok || !response.body) throw new Refusal("unreachable", `HTTP ${response.status}`)
  const out = createWriteStream(file)
  let bytes = 0
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      if ((bytes += chunk.length) > LIMIT.bytes) throw new Refusal("too_big")
      if (!out.write(chunk)) await new Promise((resolve) => out.once("drain", resolve))
    }
  } finally {
    await new Promise((resolve) => out.end(resolve))
  }
}

/** `tar` of macOS and Windows reads zip files too. Neither it nor `unzip` writes outside the folder. */
async function unpack(file: string, folder: string) {
  let result = await run("tar", ["-xf", file, "-C", folder])
  if (result.code !== 0 && !result.late) {
    const zip = await run("unzip", ["-qo", file, "-d", folder])
    if (!zip.missing) result = zip
  }
  if (result.late) throw new Refusal("timeout")
  if (result.code !== 0) throw new Refusal("broken", path.basename(file))
}

/** Refuses what is too big, or has links that lead out of the folder. */
async function measure(root: string) {
  let bytes = 0
  let files = 0
  const queue = [root]
  for (const folder of queue) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (SKIPPED.has(entry.name)) continue
      const item = path.join(folder, entry.name)
      if (entry.isDirectory()) queue.push(item)
      else if (entry.isSymbolicLink()) {
        const target = path.resolve(folder, await readlink(item))
        if (target !== root && !target.startsWith(root + path.sep)) throw new Refusal("broken", path.relative(root, item))
      } else bytes += (await lstat(item)).size
      if (++files > LIMIT.files || bytes > LIMIT.bytes) throw new Refusal("too_big")
    }
  }
}

/** Archives mostly hold one folder with everything in it. */
async function unwrap(folder: string): Promise<string> {
  for (const name of JUNK) await rm(path.join(folder, name), { recursive: true, force: true })
  const entries = await readdir(folder, { withFileTypes: true })
  return entries.length === 1 && entries[0]!.isDirectory() ? unwrap(path.join(folder, entries[0]!.name)) : folder
}

const lastLine = (text: string) => text.trim().split("\n").filter((line) => !/^\s*$|Please make sure|and the repository exists/.test(line)).pop()?.slice(0, 200) ?? ""
