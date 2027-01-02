import test from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, mkdir, writeFile, readFile, symlink, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { catalog, document, save, library } from "../src/files.ts"

test("project defaults, creation, conflicts and containment", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "factory-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  assert.equal((await catalog(root)).agents.length, 8)
  const draft = await document(root, ".opencode/agents/planner.md")
  const saved = await save(root, draft.path, draft.version, "Plan one task.")
  assert.equal(saved.body, "Plan one task.")
  await assert.rejects(save(root, draft.path, saved.version, saved.body, { model: "bad\nmode: all" }))
  const changed = await save(root, draft.path, saved.version, saved.body, { model: "provider/model", steps: "30" })
  assert.match(changed.header, /steps: 30/)
  assert.match(changed.header, /model: provider\/model/)
  await assert.rejects(save(root, draft.path, draft.version, "stale"))
  await assert.rejects(document(root, "../.env"))
  await symlink(root, join(root, ".agents"))
  await assert.rejects(document(root, ".agents/skills/example/SKILL.md"))
})

test("skill edits preserve metadata byte for byte", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "factory-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const path = ".agents/skills/retro/SKILL.md"
  await mkdir(join(root, ".agents/skills/retro"), { recursive: true })
  const header = "---\r\nname: retro\r\ndescription: >\r\n  Example\r\n---\r\n"
  await writeFile(join(root, path), header + "old")
  assert.deepEqual((await catalog(root)).skills, [path])
  assert.deepEqual(await library(root), [{ path, name: "retro", category: "Review & testing", description: "Example" }])
  const d = await document(root, path)
  await assert.rejects(save(root, path, d.version, " "))
  await save(root, path, d.version, "new")
  assert.equal(await readFile(join(root, path), "utf8"), header + "new")
})

test("skills keep their source and quoted descriptions, unreadable metadata falls back", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "factory-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const src of [".agents", ".opencode"]) {
    const dir = join(root, src, "skills", "to-spec")
    await mkdir(dir, { recursive: true })
    await writeFile(
      join(dir, "SKILL.md"),
      src === ".agents" ? '---\ndescription: "Plan: \\"test\\""\n---\nBody' : "plain",
    )
  }
  const cards = await library(root)
  assert.equal(cards.length, 2)
  assert.equal(cards[0]?.description, 'Plan: "test"')
  assert.equal(cards[0]?.category, "Planning")
  assert.equal(cards[1]?.description, "")
  assert.notEqual(cards[0]?.path, cards[1]?.path)
})
