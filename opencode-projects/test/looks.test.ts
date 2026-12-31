import { expect, test } from "bun:test"
import { existsSync, readdirSync } from "node:fs"
import path from "node:path"
import { makeWorld } from "./world.ts"

const { ICONS, COLORS, lookOf, find } = require("../gui/looks.js")
const { projectsOf, loose, moved } = require("../gui/model.js")
const folder = path.join(import.meta.dir, "../gui/icons")

test("every icon to choose is there, and the app takes that many", () => {
  for (const { name } of ICONS) expect(existsSync(path.join(folder, `${name}.svg`))).toBe(true)
  expect(readdirSync(folder).length).toBeLessThanOrEqual(64)
})

test("a project keeps its look, and has a color of its own before one is chosen", () => {
  expect(lookOf({ name: "shop" }, undefined)).toEqual(lookOf({ name: "shop" }, undefined))
  expect(COLORS[lookOf({ name: "shop" }, undefined).color]).toBeDefined()
  expect(lookOf({ name: "shop" }, { icon: "cloud", color: "teal" })).toEqual({ icon: "cloud", color: "teal", hex: COLORS.teal })
  expect(lookOf({ name: "shop" }, { icon: "gone", color: "none" })).toEqual({ icon: "folder", color: "none", hex: undefined })
})

test("icons are found in both languages", () => {
  expect(find("chmura")[0].name).toBe("cloud")
  expect(find("cloud")[0].name).toBe("cloud")
  expect(find("  ").length).toBe(ICONS.length)
})

test("projects of the same name tell where they are, and a name of the user's own wins", () => {
  const project = (id: string, canonical: string) => ({ id, canonical, vcs: "git", time: { active: 1 } })
  const prefs = { pinned: [], hidden: [], names: { c: "Sklep" } }
  const list = projectsOf([project("a", "/w/one/api"), project("b", "/w/two/api"), project("c", "/w/shop")], [], prefs)
  expect(list.map((item: any) => [item.name, item.hint])).toEqual([["api", "one"], ["api", "two"], ["Sklep", ""]])
})

test("a pinned project moves by one place, and not past the ends", () => {
  expect(moved(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"])
  expect(moved(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"])
})

test("a session of no project has an empty folder, is no project, and gets nothing of one", async () => {
  const world = await makeWorld()
  try {
    const at = encodeURIComponent(world.at("shop"))
    const scratch = async (used = "") => {
      const { ok, json } = await world.request("POST", `/api/rpc/opencode-projects/scratch?location%5Bdirectory%5D=${at}`, { input: { used } })
      if (!ok) throw new Error(JSON.stringify(json))
      return (json.output ?? json).folder as string
    }
    const first = await world.until("folder", () => scratch())
    expect(readdirSync(first)).toEqual([])
    expect(first).toStartWith(world.at(".local/share/opencode/scratch/"))
    expect(await scratch()).toBe(first)
    const created = await world.request("POST", "/api/session", { title: "Luźna", location: { directory: first } })
    expect((created.json.data ?? created.json).projectID).toStartWith("scratch-")
    expect(await scratch(first)).not.toBe(first)
    const data = require("../gui/data.js")({ EncodeUri: encodeURIComponent, RequestAsync: (method: string, route: string) => world.request(method, route) })
    const raw = await data.projects()
    expect(loose(raw.sessions).map((item: any) => item.title)).toEqual(["Luźna"])
    expect(projectsOf(raw.projects, raw.sessions, { pinned: [], hidden: [] }).map((item: any) => item.name)).not.toContain(path.basename(first))
  } finally {
    await world.stop()
  }
}, 60_000)
