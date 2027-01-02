import test from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, mkdir, writeFile, readFile, symlink, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { catalog, document, save } from "../src/files.ts"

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
  const d = await document(root, path)
  await assert.rejects(save(root, path, d.version, " "))
  await save(root, path, d.version, "new")
  assert.equal(await readFile(join(root, path), "utf8"), header + "new")
})
