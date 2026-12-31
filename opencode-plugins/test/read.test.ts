import { afterAll, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, statSync, chmodSync, symlinkSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { connectorsIn, editConfig, readConfig, skillsOff, switchConnector, switchedOff, switchPlugin, switchSkill, withoutPlugin, withPlugin } from "../src/config.ts"
import { frontmatter, inspect, titleOf } from "../src/inspect.ts"
import { whereOf } from "../src/manage.ts"
import { describe, parseSource } from "../src/source.ts"
import { fetchInto } from "../src/stage.ts"
import { CONFIG, pluginFiles, skillFiles, write } from "./world.ts"

const base = mkdtempSync(path.join(tmpdir(), "plugins-read-"))
afterAll(() => rmSync(base, { recursive: true, force: true }))
let count = 0
const folder = (files: Record<string, string>) => write(path.join(base, String(++count)), files)
const refusal = (run: () => unknown) => {
  try {
    run()
  } catch (error: any) {
    return error.code
  }
}

test("links are read as a person copies them", () => {
  const git = (url: string, spec: string, more = {}) => ({ type: "git", url: `${url}.git`, spec, ...more }) as any
  const github = "https://github.com/acme/notes"
  expect(parseSource("https://github.com/acme/notes")).toEqual(git(github, "github:acme/notes"))
  expect(parseSource(" git clone https://github.com/acme/notes.git ")).toEqual(git(github, "github:acme/notes"))
  expect(parseSource("acme/notes#v2")).toEqual(git(github, "github:acme/notes#v2", { ref: "v2" }))
  expect(parseSource("https://github.com/acme/notes/tree/main/packages/a")).toEqual(git(github, "github:acme/notes#main", { ref: "main", folder: "packages/a" }))
  expect(parseSource("https://github.com/acme/notes/blob/main/skills/a/SKILL.md")).toMatchObject({ folder: "skills/a" })
  expect(parseSource("https://gitlab.com/acme/team/notes/-/tree/main/a")).toEqual(git("https://gitlab.com/acme/team/notes", "gitlab:acme/team/notes#main", { ref: "main", folder: "a" }))
  expect(parseSource("https://egit.example.com/acme/notes")).toEqual(git("https://egit.example.com/acme/notes", "git+https://egit.example.com/acme/notes.git"))
  expect(parseSource("git@egit.example.com:acme/notes.git")).toEqual(git("ssh://git@egit.example.com/acme/notes", "git+ssh://git@egit.example.com/acme/notes.git"))
  expect(parseSource("@acme/opencode-notes@1.2.0")).toEqual({ type: "npm", spec: "@acme/opencode-notes@1.2.0" })
  expect(parseSource("https://www.npmjs.com/package/@acme/notes")).toEqual({ type: "npm", spec: "@acme/notes" })
  expect(parseSource("https://example.com/files/notes-1.0.tgz")).toMatchObject({ type: "archive" })
  expect(parseSource("~/Downloads/notes.zip")).toEqual({ type: "path", path: path.join(homedir(), "Downloads/notes.zip") })
  expect(describe(parseSource("https://github.com/acme/notes/tree/main/a"))).toBe("github.com/acme/notes/a (main)")
})

test("links with a password and what is no link are refused", () => {
  for (const link of ["https://me:ghp_x@github.com/acme/notes", "https://ghp_x@github.com/acme/notes", "https://example.com/a.zip?token=x"]) expect(refusal(() => parseSource(link))).toBe("credentials")
  for (const link of ["", "https://github.com", "ftp://example.com/a/b", "two words", "-x", "acme/notes#--upload-pack=x", "ext::sh -c x"]) expect(refusal(() => parseSource(link)) ?? parseSource(link)).toBe("address")
})

test("a plugin tells its name, parts and packages", () => {
  const found = inspect(folder({ ...pluginFiles("@acme/opencode-plugin-notes", "1.2.0", { exports: { ".": { import: "./index.js" }, "./gui-experimental": "./gui/plugin.toml" }, dependencies: { zod: "4", "@opencode/plugin": "2" } }), "gui/plugin.toml": 'name = "Notes"\n' }))
  expect(found).toMatchObject({ kind: "plugin", title: "Notes", version: "1.2.0", author: "Ada", parts: ["server", "window"], dependencies: ["zod"], old: false })
})

test("a plugin of the old kind is told apart, and one that needs building or is none is refused", () => {
  expect(inspect(folder({ "package.json": JSON.stringify({ name: "x", main: "index.ts", peerDependencies: { "@opencode-ai/plugin": "1" } }), "index.ts": "" })).old).toBe(true)
  expect(refusal(() => inspect(folder({ "package.json": JSON.stringify({ name: "x", main: "dist/index.js", dependencies: { "@opencode/plugin": "2" } }) })))).toBe("unbuilt")
  expect(refusal(() => inspect(folder({ "package.json": JSON.stringify({ name: "left-pad", main: "index.js" }), "index.js": "" })))).toBe("nothing")
  const many = { ...Object.fromEntries(["a", "b"].flatMap((name) => Object.entries(pluginFiles(`opencode-${name}`)).map(([file, text]) => [`packages/${name}/${file}`, text]))) }
  expect(refusal(() => inspect(folder(many)))).toBe("many")
})

test("skills are found in a repository of them, and in a plugin of Claude Code", () => {
  const found = inspect(folder({ ...skillFiles("pisz"), ...skillFiles("czytaj"), ".claude-plugin/plugin.json": '{"name":"biuro","version":"2.0.0"}', "commands/a.md": "x", ".claude/skills/pisz/SKILL.md": "---\nname: pisz\n---\n" }))
  expect(found).toMatchObject({ kind: "skills", title: "Biuro", version: "2.0.0", unused: ["commands"] })
  expect(found.skills.map((item) => [item.id, item.description])).toEqual([["czytaj", "Robi czytaj porządnie"], ["pisz", "Robi pisz porządnie"]])
  expect(inspect(folder({ "SKILL.md": '---\nname: "Sam jeden"\ndescription: Krótko\n---\n' })).skills).toMatchObject([{ id: "Sam-jeden", at: "" }])
})

test("texts at the top of a skill are read", () => {
  expect(frontmatter("---\nname: a\ndescription: 'b: c'\nmetadata:\n  x: 1\n---\nbody")).toMatchObject({ name: "a", description: "b: c" })
  expect(frontmatter("no")).toBeUndefined()
  expect(titleOf("opencode-agent-updates")).toBe("Agent updates")
})

test("an archive is unpacked, without the folder around it, and links out of it are refused", async () => {
  const from = folder(Object.fromEntries(Object.entries(pluginFiles("opencode-a")).map(([name, text]) => [`opencode-a/${name}`, text])))
  Bun.spawnSync(["zip", "-qr", "../a.zip", "."], { cwd: from })
  Bun.spawnSync(["tar", "-czf", "../a.tgz", "."], { cwd: from })
  for (const name of ["a.zip", "a.tgz"]) expect(inspect(await fetchInto({ type: "path", path: path.join(base, name) }, path.join(base, `out-${name}`))).name).toBe("opencode-a")
  symlinkSync("/etc", path.join(from, "opencode-a/out"))
  Bun.spawnSync(["tar", "-czf", "../b.tgz", "."], { cwd: from })
  await expect(fetchInto({ type: "path", path: path.join(base, "b.tgz") }, path.join(base, "out-b"))).rejects.toMatchObject({ code: "broken" })
  write(base, { "c.zip": "no archive" })
  await expect(fetchInto({ type: "path", path: path.join(base, "c.zip") }, path.join(base, "out-c"))).rejects.toMatchObject({ code: "broken" })
  await expect(fetchInto({ type: "path", path: "/no/such" }, path.join(base, "out-d"))).rejects.toMatchObject({ code: "missing" })
})

test("the configuration keeps its comments and its rights, and is not touched when it can't be read", async () => {
  const at = folder({ "opencode.jsonc": CONFIG.replace("PLUGIN", "/x") })
  const file = path.join(at, "opencode.jsonc")
  chmodSync(file, 0o640)
  const change = (edit: Parameters<typeof editConfig>[0]) => editConfig(edit, at)
  const now = async () => (await readConfig(at)).config
  await change(withPlugin("github:a/b"))
  await change(switchPlugin("b", false))
  await change(switchSkill("pisz", false))
  await change(switchConnector("docs", true))
  expect(switchedOff(await now())).toEqual(["b"])
  expect(skillsOff(await now())).toEqual(["pisz"])
  expect(connectorsIn(await now()).map((item) => [item.name, item.on])).toEqual([["playwright", false], ["docs", true]])
  await change(withoutPlugin("github:a/b", "b"))
  await change(switchSkill("pisz", true))
  await change(switchConnector("docs", false))
  expect((await now()).plugins).toEqual([{ package: "/x" }])
  expect((await now()).permissions).toBeUndefined()
  expect(readFileSync(file, "utf8")).toContain("// Moje ustawienia")
  expect(readFileSync(file, "utf8")).toContain("// zostaje")
  expect(statSync(file).mode & 0o777).toBe(0o640)
  const other = folder({ "opencode.json": '{ "permissions": "allow" }' })
  await expect(editConfig(switchSkill("pisz", false), other)).rejects.toMatchObject({ code: "config" })
  const broken = folder({ "opencode.json": '{ "a": ' })
  await expect(editConfig(withPlugin("x"), broken)).rejects.toMatchObject({ code: "config" })
  expect(readFileSync(path.join(broken, "opencode.json"), "utf8")).toBe('{ "a": ')
})

test("a connector tells where it runs, and nothing secret", () => {
  expect(whereOf({ type: "local", command: ["npx", "-y", "@playwright/mcp@latest", "--token=tajne"] })).toBe("npx @playwright/mcp@latest")
  expect(whereOf({ type: "local", command: ["/opt/x/server", "tajne"] })).toBe("server")
  expect(whereOf({ type: "remote", url: "https://docs.example.com/mcp?key=tajne" })).toBe("docs.example.com")
})
