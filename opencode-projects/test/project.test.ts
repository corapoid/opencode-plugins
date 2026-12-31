import { afterAll, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { add, contextFor, describe as note, EMPTY, instruct, keysOf, nameFor, parseSource, place, remove } from "../src/project.ts"

const base = realpathSync(mkdtempSync(path.join(tmpdir(), "project-")))
for (const folder of ["shop/.git", "api/.git", "api/src", "docs", "lib/.git"]) mkdirSync(path.join(base, folder), { recursive: true })
writeFileSync(path.join(base, "api/AGENTS.md"), "x")
afterAll(() => rmSync(base, { recursive: true, force: true }))
const at = (folder: string) => path.join(base, folder)
const code = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    return (error as { code?: string }).code
  }
}

test("takes a folder as a person writes it, and its repository for a folder inside", () => {
  const parse = (source: string) => parseSource(source, at("shop"), [at("shop")])
  expect(parse("../api/src")).toEqual({ path: at("api") })
  expect(parse(` ${at("docs")}/ `)).toEqual({ path: at("docs") })
  expect(parse("git@git.example.com:acme/api.git")).toEqual({ url: "git@git.example.com:acme/api.git" })
  expect(parse("https://git.example.com/acme/api/")).toEqual({ url: "https://git.example.com/acme/api" })
  expect(code(() => parse("../none"))).toBe("missing")
  expect(code(() => parse(""))).toBe("missing")
  expect(code(() => parse("../api/AGENTS.md"))).toBe("not_folder")
  expect(code(() => parse("."))).toBe("own")
  expect(code(() => parse("~"))).toBe("too_broad")
  expect(code(() => parse(path.dirname(homedir())))).toBe("too_broad")
  expect(code(() => parse("https://git.example.com/"))).toBe("address")
  for (const url of ["https://token@github.com/a/b", "https://me:secret@github.com/a/b", "ssh://me:secret@host/a/b"]) expect(code(() => parse(url))).toBe("credentials")
})

test("names are fit for @ and not used twice", () => {
  expect(nameFor({ path: "/a/my shop, new" }, [])).toBe("my-shop-new")
  expect(nameFor({ url: "git@host:acme/api.git" }, ["api", "api-2"])).toBe("api-3")
})

test("adds, describes and removes", () => {
  const one = add(EMPTY, { path: at("api") }, " The \n API ", []).project
  expect(one.repositories).toEqual([{ name: "api", path: at("api"), description: "The API" }])
  expect(code(() => add(one, { path: at("api") }, undefined, []))).toBe("known")
  expect(note(one, "api", "").repositories).toEqual([{ name: "api", path: at("api") }])
  expect(code(() => note(one, "api", "x".repeat(501)))).toBe("too_long")
  expect(code(() => remove(one, "docs"))).toBe("unknown")
  expect(remove(one, "api")).toEqual(EMPTY)
  expect(code(() => instruct(one, "x".repeat(40_001)))).toBe("too_long")
})

test("tells a session of the repositories and the instructions, and nothing without them", () => {
  expect(contextFor(at("shop"), EMPTY, [])).toBeUndefined()
  const project = { instructions: "Write Polish.", repositories: [{ name: "api", path: at("api"), description: "The API" }, { name: "gone", path: at("gone") }, { name: "lib", url: "https://host/a/lib" }] }
  const tell = () => contextFor(at("shop"), project, project.repositories.map((item) => place(item, new Map([["lib", at("lib")]]))))!
  const text = tell()
  expect(text).toContain("has 4 repositories")
  expect(text).toContain(`- api: The API\n  ${at("api")}\n  Its own rules are in ${at("api/AGENTS.md")}`)
  expect(text).toContain(`The folder ${at("gone")} is gone`)
  expect(text).toContain("https://host/a/lib, not downloaded yet")
  writeFileSync(at("lib/.git/index"), "")
  expect(tell()).toContain(`${at("lib")}\n  A copy of https://host/a/lib for reading only`)
  expect(text).toContain("Write Polish.")
})

test("a project is found by its id and by its folder", () => {
  expect(keysOf({ directory: "/r/src", project: { id: "1", canonical: "/r" } })).toEqual(["project/1", "folder//r"])
  expect(keysOf({ directory: "/notes", project: { id: "global", canonical: "/" } })).toEqual(["folder//notes"])
})
