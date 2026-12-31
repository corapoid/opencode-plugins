import { afterAll, beforeAll, expect, test } from "bun:test"
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { isNewer, newerOf } from "../src/updates.ts"
import { makeWorld, pluginFiles, write } from "./world.ts"

let world: Awaited<ReturnType<typeof makeWorld>>
beforeAll(async () => void (world = await makeWorld({ inFolder: true })), 60_000)
afterAll(() => world?.stop())

const own = path.resolve(import.meta.dir, "..")
const folder = (name: string) => world.at(".config/opencode/plugins", name)
const within = (name: string, files: Record<string, string>) => Object.fromEntries(Object.entries(files).map(([file, text]) => [`${name}/${file}`, text]))
const known = async (name: string) => (await world.call("list")).plugins.find((item: any) => item.target === folder(name))
const versionOf = (name: string) => JSON.parse(readFileSync(`${folder(name)}/package.json`, "utf8")).version

test("versions are compared as numbers", () => {
  expect(isNewer("1.10.0", "1.9.0")).toBe(true)
  expect(isNewer("1.9", "1.9.0")).toBe(false)
  expect(isNewer("1.0.0", "1.0.0-beta.2")).toBe(true)
  expect(isNewer("1.0.0-beta.10", "1.0.0-beta.2")).toBe(true)
  expect(isNewer("1.0.0-beta", "1.0.0")).toBe(false)
  expect(isNewer("latest", "1.0.0")).toBe(false)
  const source = { type: "git", url: "x", spec: "x" } as const
  expect(newerOf("", { source, commit: "a".repeat(40) }, { commit: "b".repeat(40), version: "" })).toBe("bbbbbbb")
  expect(newerOf("", { source }, { commit: "b".repeat(40), version: "" })).toBe("")
})

test("a plugin from a folder of a repository is told to be outdated, and is updated from there", async () => {
  const link = world.repo("set", { ...within("opencode-one", pluginFiles("opencode-one")), ...within("opencode-two", pluginFiles("opencode-two")) })
  const seen = await world.call("look", { source: `${link}/tree/main/opencode-one` })
  expect(seen).toMatchObject({ updates: true })
  await world.call("install", { token: seen.token, skills: [] })
  // Copied by hand, and tells of its repository itself.
  const repository = { type: "git", url: `git+${link}.git`, directory: "opencode-two" }
  write(folder("opencode-two"), pluginFiles("opencode-two", "0.9.0", { repository }))
  // Someone works on this one.
  write(folder("opencode-three"), pluginFiles("opencode-three", "0.1.0", { repository }))
  mkdirSync(`${folder("opencode-three")}/.git`)
  expect(await world.call("check", { force: true })).toEqual({ unreachable: [] })
  expect(await known("opencode-one")).toMatchObject({ latest: "", from: "git.example.com/acme/set/opencode-one (main)" })
  expect(await known("opencode-two")).toMatchObject({ latest: "1.0.0" })
  expect(await known("opencode-three")).toMatchObject({ latest: "", from: "" })

  world.repo("set", within("opencode-one", pluginFiles("opencode-one", "1.1.0")))
  // An answer holds for hours, unless the user asks.
  await world.call("check", { force: false })
  expect(await known("opencode-one")).toMatchObject({ latest: "" })
  await world.call("check", { force: true })
  expect(await known("opencode-one")).toMatchObject({ version: "1.0.0", latest: "1.1.0" })
  expect(await world.call("update", { target: folder("opencode-one") })).toEqual({})
  expect(await known("opencode-one")).toMatchObject({ version: "1.1.0", latest: "" })
  expect(await world.call("update", { target: folder("opencode-two") })).toEqual({})
  expect(versionOf("opencode-two")).toBe("1.0.0")
  expect(readdirSync(world.at(".local/share/opencode/plugins-removed")).filter((name) => /^opencode-(one|two)-/.test(name)).length).toBe(2)
  expect(readdirSync(world.at(".local/share/opencode/plugins-staging"))).toEqual([])

  expect(await world.call("update", { target: folder("opencode-three") })).toMatchObject({ refused: "unknown" })
  expect(await world.call("update", { target: world.at("work") })).toMatchObject({ refused: "unknown" })
  // Another plugin took its place in the repository.
  world.repo("set", within("opencode-two", pluginFiles("opencode-other", "3.0.0")))
  expect(await world.call("update", { target: folder("opencode-two") })).toMatchObject({ refused: "missing" })
  expect(versionOf("opencode-two")).toBe("1.0.0")
  expect(readdirSync(world.at(".local/share/opencode/plugins-staging"))).toEqual([])
}, 60_000)

test("a repository that doesn't answer is named, and what is known of others stays", async () => {
  write(folder("opencode-lost"), pluginFiles("opencode-lost", "1.0.0", { repository: "https://git.example.com/acme/lost" }))
  expect(await world.call("check", { force: true })).toEqual({ unreachable: ["https://git.example.com/acme/lost.git"] })
  expect(await known("opencode-lost")).toMatchObject({ latest: "" })
}, 60_000)

test("this plugin updates itself", async () => {
  const files = world.at("host/opencode-plugins.git/opencode-plugins")
  for (const part of ["package.json", "src", "gui"]) cpSync(path.join(own, part), path.join(files, part), { recursive: true })
  const manifest = JSON.parse(readFileSync(path.join(files, "package.json"), "utf8"))
  writeFileSync(path.join(files, "package.json"), JSON.stringify({ ...manifest, version: "99.0.0" }))
  const link = world.repo("opencode-plugins", {})
  const target = folder("opencode-plugins")
  writeFileSync(path.join(target, "package.json"), JSON.stringify({ ...manifest, repository: { ...manifest.repository, url: `git+${link}.git` } }))
  await world.until("its update is known", async () => {
    await world.call("check", { force: true })
    return (await known("opencode-plugins"))?.latest === "99.0.0"
  })
  expect(await world.call("update", { target })).toEqual({})
  expect(versionOf("opencode-plugins")).toBe("99.0.0")
  await world.until("the new one answers", async () => (await known("opencode-plugins"))?.version === "99.0.0")
  expect(existsSync(target)).toBe(true)
}, 60_000)
