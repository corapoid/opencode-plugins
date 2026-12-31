import { expect, test } from "bun:test"
import { createRequire } from "node:module"

const { entriesOf, matcher, readable, signOf, versionOf } = createRequire(import.meta.url)("../gui/model.js")
const about = { title: "Notes", version: "1.0.0", description: "Opis", author: "", homepage: "", icon: "", locales: { pl: { title: "Notatki" } } }
const known = {
  skillsFolder: "/c/skills", skillsOff: ["b", "gone"],
  plugins: [
    { target: "/c/plugins/notes", type: "local", name: "notes", off: "", ...about },
    { target: "github:a/b", type: "package", name: "b", off: "", ...about, title: "B", locales: {} },
    { target: "/c/plugins/off", type: "local", name: "opencode-off", off: "off-id", ...about, title: "Off", locales: {} },
  ],
  connectors: [{ name: "docs", on: false, type: "remote", where: "docs.example.com" }],
}
const live = (id: string, source: object, state: object = { status: "active" }) => ({ id, source, state, features: {} })

test("what is known and what runs become one list", () => {
  const { plugins, connectors, skills, builtin } = entriesOf(known, [
    live("notes", { type: "local", path: "/c/plugins/notes/src/index.ts" }), live("ponytail", { type: "sdk" }), live("opencode.git", { type: "builtin" }), live("", { type: "package", target: "github:a/b", version: "a".repeat(40), outdated: true }, { status: "failed", error: "x" }),
  ], [{ name: "docs", status: { status: "disabled" } }, { name: "chrome-devtools", status: { status: "connected" } }], [{ id: "a", name: "a", path: "/c/skills/a/SKILL.md" }, { id: "b", name: "b", path: "/else/b/SKILL.md" }], "pl-PL")
  expect(plugins.map((item: any) => [item.title, item.id, item.status, item.on, item.removable, item.version])).toEqual([
    ["B", "b", "failed", true, true, "aaaaaaa"], ["Notatki", "notes", "on", true, true, "1.0.0"], ["Off", "off-id", "off", false, true, "1.0.0"], ["Ponytail", "ponytail", "on", true, false, ""],
  ])
  expect(connectors.map((item: any) => [item.title, item.on, item.own])).toEqual([["Chrome devtools", true, false], ["Docs", false, true]])
  expect(skills.map((item: any) => [item.id, item.on, item.removable])).toEqual([["a", true, true], ["b", false, false], ["gone", false, false]])
  expect(builtin).toEqual([{ id: "opencode.git", title: "Git", on: true }])
})

test("a plugin that failed before telling its name is listed by its folder", () => {
  const { plugins } = entriesOf({ ...known, plugins: [], connectors: [], skillsOff: [] }, [{ source: { type: "local", path: "/c/plugins/zepsuta" }, state: { status: "failed", error: "x" } }], [], [], "en")
  expect(plugins.map((item: any) => [item.id, item.title, item.status])).toEqual([["zepsuta", "Zepsuta", "failed"]])
})

test("names are read, found and signed", () => {
  expect(readable("opencode-agent_updates")).toBe("Agent updates")
  expect(versionOf("1.2.3")).toBe("1.2.3")
  expect(signOf("GitHub-mcp", "remote")).toBe("brand-github")
  expect(signOf("x", "local")).toBe("server")
  expect([{ title: "Notatki", description: "z sesji" }, { title: "Inne" }].filter(matcher("SESJI not"))).toHaveLength(1)
})
