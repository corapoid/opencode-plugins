import { afterAll, beforeAll, expect, test } from "bun:test"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { makeWorld, pluginFiles, skillFiles, write } from "./world.ts"

let world: Awaited<ReturnType<typeof makeWorld>>
beforeAll(async () => void (world = await makeWorld()), 60_000)
afterAll(() => world?.stop())

const install = async (source: string, skills: string[] = []) => {
  const seen = await world.call("look", { source })
  if (seen.refused) throw new Error(JSON.stringify(seen))
  expect(await world.call("install", { token: seen.token, skills })).toEqual({})
  return seen
}
const runs = (id: string) => world.until(`${id} runs`, async () => (await world.running()).find((item) => item.id === id && item.state.status === "active"))
const gone = (id: string) => world.until(`${id} is gone`, async () => !(await world.running()).some((item) => item.id === id))
const config = () => readFileSync(world.at(".config/opencode/opencode.jsonc"), "utf8")
const removed = () => readdirSync(world.at(".local/share/opencode/plugins-removed"))

test("a plugin from a repository's link is looked at first, then OpenCode installs it, and it can be switched off and removed", async () => {
  const link = world.repo("notes", pluginFiles("opencode-notes"))
  const seen = await world.call("look", { source: link })
  expect(seen).toMatchObject({ kind: "plugin", title: "Notes", version: "1.0.0", from: "git.example.com/acme/notes", updates: true, replaces: "" })
  expect(config()).not.toContain("acme/notes")
  await world.call("install", { token: seen.token, skills: [] })
  const spec = "git+https://git.example.com/acme/notes.git"
  expect(config()).toContain(spec)
  expect(await runs("opencode-notes")).toMatchObject({ source: { type: "package", target: spec, version: expect.any(String) } })
  expect((await world.call("list")).plugins).toContainEqual(expect.objectContaining({ target: spec, title: "Notes", description: "Opis opencode-notes", off: "" }))

  await world.call("toggle", { kind: "plugin", id: "opencode-notes", target: spec, on: false })
  await gone("opencode-notes")
  expect((await world.call("list")).plugins).toContainEqual(expect.objectContaining({ target: spec, off: "opencode-notes" }))
  await world.call("toggle", { kind: "plugin", id: "opencode-notes", target: spec, on: true })
  await runs("opencode-notes")
  await world.call("remove", { kind: "plugin", id: "opencode-notes", target: spec })
  await gone("opencode-notes")
  expect(config()).not.toContain("notes")
  expect(config()).toContain("// Moje ustawienia")
}, 60_000)

test("a plugin from a package is copied, a newer one takes its place, and the old one is kept aside", async () => {
  const from = write(world.at("old/opencode-zip"), pluginFiles("opencode-zip"))
  Bun.spawnSync(["zip", "-qr", world.at("a.zip"), "."], { cwd: from })
  expect(await install(world.at("a.zip"))).toMatchObject({ updates: false, replaces: "" })
  await runs("opencode-zip")
  const target = world.at(".config/opencode/plugins/opencode-zip")
  const next = write(world.at("new/opencode-zip"), {
    ...pluginFiles("opencode-zip", "2.0.0"),
    "index.js": `import { writeFileSync } from "node:fs"\nexport default { id: "opencode-zip", setup() { writeFileSync(${JSON.stringify(world.at("second"))}, "") } }\n`,
  })
  expect(await install(next)).toMatchObject({ version: "2.0.0", replaces: "1.0.0" })
  expect(JSON.parse(readFileSync(`${target}/package.json`, "utf8")).version).toBe("2.0.0")
  expect(existsSync(next)).toBe(true)
  // OpenCode misses a folder that goes while it is still loading what replaced the first one.
  await world.until("the newer one runs", async () => existsSync(world.at("second")))
  await world.call("remove", { kind: "plugin", id: "opencode-zip", target })
  await gone("opencode-zip")
  expect(existsSync(target)).toBe(false)
  expect(removed().filter((name) => name.startsWith("opencode-zip-")).length).toBe(2)
}, 60_000)

test("chosen skills of a repository are added, switched off and removed", async () => {
  const link = world.repo("skills", { ...skillFiles("pisz"), ...skillFiles("czytaj") })
  const seen = await install(link, ["pisz"])
  expect(seen.skills.map((item: any) => [item.id, item.taken])).toEqual([["czytaj", false], ["pisz", false]])
  const skill = () => world.request("GET", "/api/skill").then(({ json }) => json.data.find((item: any) => item.id === "pisz"))
  const { path: file } = await world.until("skill", skill)
  expect(existsSync(world.at(".config/opencode/skills/pisz/scripts/a.sh"))).toBe(true)
  expect(existsSync(world.at(".config/opencode/skills/czytaj"))).toBe(false)
  await world.call("toggle", { kind: "skill", id: "pisz", target: file, on: false })
  expect((await world.call("list")).skillsOff).toEqual(["pisz"])
  await world.call("remove", { kind: "skill", id: "pisz", target: file })
  await world.until("no skill", async () => !(await skill()))
  expect((await world.call("list")).skillsOff).toEqual([])
}, 60_000)

test("a connector is switched on in the configuration, and tells nothing secret", async () => {
  const { connectors } = await world.call("list")
  expect(connectors).toEqual([
    { name: "playwright", on: false, type: "local", where: "npx @playwright/mcp@latest" },
    { name: "docs", on: false, type: "remote", where: "docs.example.com" },
  ])
  const disabled = async (name: string) => (await world.request("GET", "/api/mcp")).json.data.find((item: any) => item.name === name)?.status.status === "disabled"
  expect(await disabled("docs")).toBe(true)
  await world.call("toggle", { kind: "connector", id: "docs", target: "", on: true })
  await world.until("switched on", async () => !(await disabled("docs")))
}, 60_000)

test("what can't be done says why, and leaves nothing behind", async () => {
  expect(await world.call("look", { source: "https://git.example.com/acme/none" })).toMatchObject({ refused: "unreachable" })
  expect(await world.call("look", { source: world.repo("plain", { "README.md": "x" }) })).toMatchObject({ refused: "nothing" })
  expect(await world.call("look", { source: "https://me:secret@git.example.com/acme/none" })).toMatchObject({ refused: "credentials", detail: "" })
  expect(await world.call("install", { token: "../../x", skills: [] })).toMatchObject({ refused: "expired" })
  expect(await world.call("remove", { kind: "plugin", id: "x", target: world.at("work") })).toMatchObject({ refused: "unknown" })
  expect(await world.call("remove", { kind: "skill", id: "x", target: world.at("work/README.md") })).toMatchObject({ refused: "unknown" })
  expect(await world.call("toggle", { kind: "plugin", id: "opencode-plugins", target: "", on: false })).toMatchObject({ refused: "unknown" })
  const seen = await world.call("look", { source: world.repo("notes", pluginFiles("opencode-notes")) }).catch(() => undefined)
  if (seen?.token) await world.call("cancel", { token: seen.token })
  expect(readdirSync(world.at(".local/share/opencode/plugins-staging"))).toEqual([])
}, 60_000)

test("a plugin that another file adds is switched off and removed in that file", async () => {
  const link = world.repo("lazy", pluginFiles("@acme/opencode-lazy"))
  const spec = `git+${link}.git`
  // As OpenCode 1 wrote it, in the home folder: it is applied after the user's own file.
  write(world.base, { ".opencode/opencode.json": JSON.stringify({ $schema: "https://opencode.ai/config.json", plugin: [spec] }) })
  // Left by a switch that wrote to the user's own file, where it has no effect.
  await world.call("toggle", { kind: "plugin", id: "opencode-lazy", target: "", on: false })
  const file = () => JSON.parse(readFileSync(world.at(".opencode/opencode.json"), "utf8"))
  const known = async () => (await world.call("list")).plugins.find((item: any) => item.target === spec)
  await runs("opencode-lazy")
  expect(config()).toContain('"-opencode-lazy"')
  expect(await known()).toMatchObject({ off: "", files: [{ path: world.at(".opencode/opencode.json"), shared: false }] })

  await world.call("toggle", { kind: "plugin", id: "opencode-lazy", target: spec, on: false })
  await gone("opencode-lazy")
  expect(await known()).toMatchObject({ off: "opencode-lazy" })
  expect(file()).toMatchObject({ plugin: [spec], plugins: ["-opencode-lazy"] })
  expect(config()).not.toContain("lazy")
  await world.call("toggle", { kind: "plugin", id: "opencode-lazy", target: spec, on: true })
  await runs("opencode-lazy")

  await world.call("remove", { kind: "plugin", id: "opencode-lazy", target: spec })
  await gone("opencode-lazy")
  expect(file()).toEqual({ $schema: "https://opencode.ai/config.json" })
  expect(await known()).toBeUndefined()
}, 60_000)

test("a plugin of a project is told to be shared, and is switched off in the project's file", async () => {
  const folder = write(world.at("shared-plugin"), pluginFiles("opencode-shared"))
  write(world.at("work"), { ".opencode/opencode.jsonc": '{\n  // Zespół\n  "plugins": ["../../shared-plugin"]\n}\n' })
  await runs("opencode-shared")
  const known = async () => (await world.call("list")).plugins.find((item: any) => item.target === folder)
  expect(await known()).toMatchObject({ off: "", title: "Shared", files: [{ path: world.at("work/.opencode/opencode.jsonc"), shared: true }] })
  await world.call("toggle", { kind: "plugin", id: "opencode-shared", target: folder, on: false })
  await gone("opencode-shared")
  const text = readFileSync(world.at("work/.opencode/opencode.jsonc"), "utf8")
  expect(text).toContain("// Zespół")
  expect(text).toContain('"-opencode-shared"')
  await world.call("remove", { kind: "plugin", id: "opencode-shared", target: folder })
  expect(readFileSync(world.at("work/.opencode/opencode.jsonc"), "utf8")).not.toContain("shared")
  expect(existsSync(folder)).toBe(true)
}, 60_000)
