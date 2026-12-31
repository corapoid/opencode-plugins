import { expect, test } from "bun:test"

const { projectsOf, joined, projectAt, traces, artifactsOf, ago } = require("../gui/model.js")

const project = (id: string, canonical: string, active: number, more = {}) => ({ id, canonical, vcs: "git", time: { created: 1, updated: 1, active }, ...more })
const session = (id: string, projectID: string, directory: string, idle: number, updated = idle) => ({ id, projectID, location: { directory }, time: { created: 1, busy: idle - 1, idle, updated } })
const none = { pinned: [], hidden: [] }

test("projects go by their last work, whatever was looked at since", () => {
  const projects = [project("a", "/w/a", 5), project("b", "/w/b", 9, { name: "Sklep" })]
  const list = projectsOf(projects, [session("1", "a", "/w/a", 10, 99), session("2", "b", "/w/b/sub", 20), session("3", "a", "/w/a", 15)], none)
  expect(list.map((item: any) => [item.name, item.latest.id])).toEqual([["Sklep", "2"], ["a", "3"]])
})

test("a folder without version control is a project of its own, and so is a repository without sessions", () => {
  const list = projectsOf([project("a", "/w/a", 5), { id: "g", canonical: "/", time: { active: 1 } }], [session("1", "g", "/x/notes", 10), session("2", "g", "/x/other", 8)], none)
  expect(list.map((item: any) => item.key)).toEqual(["dir:/x/notes", "dir:/x/other", "a"])
  expect(list[2].latest).toBeNull()
})

test("pinned projects come first, in the order they were pinned", () => {
  const projects = ["a", "b", "c", "d"].map((id, at) => project(id, `/w/${id}`, at))
  const list = projectsOf(projects, [], { pinned: ["b", "a"], hidden: ["c"] })
  expect(list.map((item: any) => item.key)).toEqual(["b", "a", "d", "c"])
  expect(list[3].hidden).toBe(true)
})

test("a folder belongs to the closest project above it", () => {
  const list = projectsOf([project("a", "/w", 1), project("b", "/w/in", 1), project("c", "/w/inner", 1)], [], none)
  expect(projectAt(list, "/w/in/src").key).toBe("b")
  expect(projectAt(list, "/elsewhere")).toBeUndefined()
})

test("messages tell of files, and of pull requests the agent made or named", () => {
  const tool = (name: string, input: object, text = "", metadata = {}) => ({ type: "tool", name, state: { status: "completed", input, content: [{ type: "text", text }], metadata } })
  const found = traces([
    { type: "assistant", snapshot: { files: ["/w/a/x.ts"] }, content: [
      tool("write", { path: "docs/a.md" }), tool("patch", { patchText: "*** Begin Patch\n*** Add File: new.ts\n+1\n*** Delete File: gone.ts\n*** End Patch" }),
      tool("image_generate", {}, "", { path: "/tmp/img.png" }), tool("shell", { command: "gh issue list" }, "https://github.com/o/r/issues/1"),
      tool("shell", { command: "gh pr create --fill" }, "https://github.com/o/r/pull/7\n"), { type: "tool", name: "write", state: { status: "error", input: { path: "no.md" } } },
      { type: "text", text: "See https://gitlab.com/o/r/-/merge_requests/3 and https://github.com/o/r/pull/7." },
    ] },
  ])
  expect(found.files.sort()).toEqual(["/tmp/img.png", "/w/a/x.ts", "docs/a.md", "new.ts"])
  expect(found.links).toEqual([{ url: "https://github.com/o/r/pull/7", title: "o/r #7" }, { url: "https://gitlab.com/o/r/-/merge_requests/3", title: "o/r !3" }])
})

test("a file is listed once, by its path from the session's folder", () => {
  const change = (file: string, status = "added") => ({ file, status, additions: 1, deletions: 0 })
  const found = artifactsOf({ directory: "/w/shop/web", subpath: "web", diff: [change("web/page.html"), change("api/main.go", "deleted")], files: ["page.html", "/w/shop/web/page.html", "/tmp/img.png"], links: [], published: [] })
  expect(found.documents.map((item: any) => item.path)).toEqual(["/tmp/img.png", "page.html"])
  expect(found.files.map((item: any) => [item.path, item.status])).toEqual([["/w/shop/api/main.go", "deleted"]])
})

test("ages are told in the largest unit that fits", () => {
  expect(ago(1000, 2000)).toBeNull()
  expect(ago(0, 5 * 60_000)).toEqual([-5, "minute"])
  expect(ago(0, 26 * 3_600_000)).toEqual([-1, "day"])
})

test("a folder that the server knows under several ids is one project", () => {
  const projects = [project("old", "/w/shop", 5), project("new", "/w/shop", 9), project("else", "/x/shop", 1)]
  const list = projectsOf(projects, [session("1", "old", "/w/shop", 20), session("2", "new", "/w/shop", 10)], none)
  expect(list.map((item: any) => [item.key, item.ids, item.hint])).toEqual([["new", ["old", "new"], "w"], ["else", ["else"], "x"]])
  expect(list[0].latest.id).toBe("1")
  expect(joined(projects).get("old").id).toBe("new")
  // Alone under its name, it needs no hint.
  expect(projectsOf(projects.slice(0, 2), [], none).map((item: any) => item.hint)).toEqual([""])
})
