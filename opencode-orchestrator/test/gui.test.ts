import { expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"

const gui = path.join(import.meta.dir, "../gui")
const read = (file: string) => readFileSync(path.join(gui, file), "utf8")
const en: Record<string, string> = JSON.parse(read("locales/en.json"))
const pl: Record<string, string> = JSON.parse(read("locales/pl.json"))
const board = require("../gui/board.js")
const base = (key: string) => key.replace(/\.(one|few|many|other)$/, "")
const holes = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((item) => item[1]).sort()

test("both languages have every message, with the same placeholders", () => {
  expect([...new Set(Object.keys(pl).map(base))].sort()).toEqual([...new Set(Object.keys(en).map(base))].sort())
  for (const key of Object.keys(en)) expect([key, holes(pl[key]!)]).toEqual([key, holes(en[key]!)])
})

test("every message the interface asks for exists, and none is left over", () => {
  const code = readdirSync(gui).filter((file) => file.endsWith(".js")).map(read).join("\n")
  const known = new Set(Object.keys(en).map(base))
  for (const [, key] of code.matchAll(/\bt\("([\w.]+)"/g)) expect([key, known.has(key!)]).toEqual([key, true])
  const status = readFileSync(path.join(gui, "../src/types.ts"), "utf8").match(/export type Status =([\s\S]*?)\n\n/)![1]!
  for (const [, name] of status.matchAll(/"(\w+)"/g)) expect([name, `status.${name}` in en, board.variant(name) !== undefined]).toEqual([name, true, true])
  const codes = ["engine", "run", "index", "github"].flatMap((file) => [...readFileSync(path.join(gui, `../src/${file}.ts`), "utf8").matchAll(/new Refusal\(\s*"(\w+)"/g)].map((item) => item[1]))
  expect(codes.filter((code) => !(`error.${code}` in en))).toEqual([])
  const built = /^(status|column|tab|error|settings|tasks\.empty)\./
  expect([...known].filter((key) => !built.test(key) && !code.includes(`"${key}"`))).toEqual([])
})

test("a card moves between columns, and what needs you comes first", () => {
  const workers = [
    { id: "w1", column: "building", status: "working" },
    { id: "w2", column: "building", status: "blocked", attention: true },
    { id: "w3", column: "done", status: "stopped", issue: 4 },
  ]
  expect(board.columns(workers).map((item: any) => [item.column, item.workers.map((worker: any) => worker.id)])).toEqual([
    ["building", ["w2", "w1"]], ["validating", []], ["in_review", []], ["ready", []], ["done", ["w3"]],
  ])
  expect(board.canStart(board.workerOf(workers, 4))).toBe(true)
  expect(board.canStart(board.workerOf([...workers, { id: "w4", column: "ready", issue: 4 }], 4))).toBe(false)
  expect(board.canStart({ column: "done", status: "merged" })).toBe(false)
})
