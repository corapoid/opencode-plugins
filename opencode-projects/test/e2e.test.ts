import { afterAll, beforeAll, expect, test } from "bun:test"
import { makeWorld } from "./world.ts"

const { projectsOf } = require("../gui/model.js")
let world: Awaited<ReturnType<typeof makeWorld>>
let data: any
const ids: Record<string, string> = {}

beforeAll(async () => {
  world = await makeWorld()
  data = require("../gui/data.js")({ EncodeUri: encodeURIComponent, RequestAsync: (method: string, path: string) => world.request(method, path) })
  ids.landing = await world.session("shop", "Strona", "LANDING")
  ids.sub = await world.session("shop/src", "Podfolder", "SUB")
  ids.notes = await world.session("notatki", "Zakupy", "NOTES")
}, 90_000)
afterAll(() => world?.stop())

test("the plugin loads, and lists repositories and plain folders", async () => {
  const { json } = await world.request("GET", "/api/plugin")
  expect(JSON.stringify(json)).toContain("opencode-projects")
  const raw = await data.projects()
  expect(projectsOf(raw.projects, raw.sessions, { pinned: [], hidden: [] }).map((item: any) => item.name)).toEqual(["notatki", "shop"])
})

test("a project has the sessions of its subfolders, and a plain folder its own", async () => {
  const raw = await data.projects()
  const [notes, shop] = projectsOf(raw.projects, raw.sessions, { pinned: [], hidden: [] })
  expect((await data.sessions(shop)).sessions.map((item: any) => item.title).sort()).toEqual(["Podfolder", "Strona"])
  expect((await data.sessions(notes)).sessions.map((item: any) => item.title)).toEqual(["Zakupy"])
})

test("what a session made is found in its changes and messages", async () => {
  const made = await data.artifacts(ids.landing, world.at("shop"))
  expect(made.documents.map((item: any) => [item.path, item.added])).toEqual([["docs/plan.md", 4], ["public/index.html", 1]])
  expect(made.files.map((item: any) => item.path)).toEqual(["src/cart.ts"])
  expect(made.links).toEqual([{ url: "https://github.com/acme/shop/pull/12", title: "acme/shop #12" }])
  const sub = await data.artifacts(ids.sub, world.at("shop/src"), "src")
  expect(sub.documents.map((item: any) => [item.path, item.absolute])).toEqual([["note.md", world.at("shop/src/note.md")]])
  const notes = await data.artifacts(ids.notes, world.at("notatki"))
  expect(notes.documents.map((item: any) => item.path)).toEqual(["lista.md"])
})

test("messages that came later are added to what was read", async () => {
  await world.request("POST", `/api/session/${ids.notes}/prompt`, { text: "gotowe" })
  await Bun.sleep(1500)
  const again = await data.artifacts(ids.notes, world.at("notatki"))
  expect(again.documents.map((item: any) => item.path)).toEqual(["lista.md"])
})
