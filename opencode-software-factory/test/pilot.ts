import test from "node:test"
import assert from "node:assert/strict"
import { parsePlan, available, safe, quality } from "../src/plan.ts"
import { initial, tick, type Card, type PilotIO, type State } from "../src/pilot.ts"
const ticket = (name: string, after: number[] = [], paths = [name]) => ({
  title: name,
  body: "Acceptance criteria and tests",
  after,
  paths,
})
test("reject cycles, unknown edges and unbounded output", () => {
  for (const plan of [[ticket("a", [2]), ticket("b", [1])], [ticket("a", [2])], [], Array(51).fill(ticket("a"))])
    assert.throws(() => parsePlan(JSON.stringify(plan)))
})
test("fill free slots, respect dependencies and overlapping paths", () => {
  const jobs = parsePlan(JSON.stringify([ticket("src"), ticket("src/ui"), ticket("docs"), ticket("billing", [1])]))
  assert.deepEqual(
    available(jobs, 8).map((x) => x.title),
    ["src", "docs"],
  )
  jobs[0]!.state = "running"
  assert.deepEqual(
    available(jobs, 1).map((x) => x.title),
    ["docs"],
  )
  jobs[0]!.state = "merged"
  assert.equal(available(jobs, 3).length, 3)
  assert.equal(available(jobs, 0).length, 0)
  assert.equal(
    available(parsePlan(JSON.stringify(Array.from({ length: 8 }, (_, i) => ticket(String(i))))), 10).length,
    4,
  )
})
test("fail closed on incomplete CI and risky changes", () => {
  const checks = ["typecheck", "unit", "integration", "e2e"].map((name) => ({ name, conclusion: "SUCCESS" }))
  assert.equal(quality(checks), true)
  assert.equal(quality(checks.slice(1)), false)
  assert.equal(quality([...checks, { name: "security", conclusion: "FAILURE" }]), false)
  assert.equal(safe(["docs/usage.md"], ["easy-to-undo"]), true)
  for (const files of [[], ["src/api.ts"], ["docs/../secret.md"], ["db/migration.sql"]])
    assert.equal(safe(files, ["easy-to-undo"]), false)
  assert.equal(safe(["README.md"], ["easy-to-undo", "hard-to-undo"]), false)
})

function fixture() {
  const state = initial()
  const events: string[] = []
  const cards: Card[] = []
  const checks = ["typecheck", "unit", "integration", "e2e"].map((name) => ({ name, conclusion: "SUCCESS" }))
  const io: PilotIO = {
    active: () => true,
    commit: async () => {},
    parent: async () => ({ number: 100, title: "Build app", body: "Test" }),
    plan: async () => ({ text: JSON.stringify([ticket("a"), ticket("b"), ticket("c", [1, 2])]), session: "plan" }),
    publish: async (_, j, i) => {
      events.push(`publish ${j.title}`)
      return i
    },
    link: async () => {},
    cards: async () => cards,
    beforeReview: async () => "",
    launch: async (issue) => {
      events.push(`launch ${issue}`)
      const id = `w${issue}`
      cards.push({ id, issue, session: id, column: "building", status: "working" })
      return id
    },
    retry: async (id) => {
      events.push("retry " + id)
    },
    review: async (id) => {
      events.push("review " + id)
    },
    inspect: async () => ({ head: "sha", files: ["README.md"], labels: ["easy-to-undo"], checks, clean: true }),
    merge: async (id) => {
      events.push("merge " + id)
    },
    slots: () => 4,
    qa: async () => ({ sha: "final", checks }),
    retro: async () => "retro",
    report: async () => {
      events.push("report")
    },
  }
  return { state, io, cards, events, checks }
}
test("custom merge policy requires all paths and labels, never risky PRs", () => {
  const policy = { paths: ["src/ui/", "test/"], label: "automerge", maxFiles: 2, copilot: "required" as const }
  const labels = ["easy-to-undo", "automerge"]
  assert.ok(safe(["src/ui/view.ts", "test/view.ts"], labels, policy))
  for (const path of ["src/ui-old/foo", "src/ui/../foo", "src/ui/migrations/schema.sql", "test/api/v1.ts"])
    assert.ok(!safe([path], labels, policy))
  assert.ok(!safe(["src/ui/view.ts"], ["easy-to-undo"], policy))
  assert.ok(!safe(["src/ui/view.ts"], [...labels, "hard-to-undo"], policy))
  assert.ok(!safe(["test/a", "test/b", "test/c"], labels, policy))
})
test("manual idle, recover without duplicates, refill the DAG, require final CI, publish once", async () => {
  const { state, io, cards, events, checks } = fixture()
  await tick(state, io)
  assert.equal(events.length, 0)
  state.mode = "supervised"
  await tick(state, io)
  const saved: State = JSON.parse(JSON.stringify(state))
  await tick(saved, io)
  assert.deepEqual(events, ["publish a", "publish b", "publish c", "launch 1", "launch 2"])
  for (const card of cards) Object.assign(card, { status: "merged", column: "done" })
  await tick(saved, io)
  assert.equal(events.at(-1), "launch 3")
  cards[2]!.status = "merged"
  checks[0]!.conclusion = "FAILURE"
  await tick(saved, io)
  assert.ok(!saved.run?.done)
  checks[0]!.conclusion = "SUCCESS"
  await tick(saved, io)
  await tick(saved, io)
  assert.equal(events.filter((x) => x === "report").length, 1)
})
test("review once; only auto merges one approved, unchanged documentation head per cycle", async () => {
  const { state, io, cards, events } = fixture()
  state.mode = "supervised"
  await tick(state, io)
  for (const card of cards)
    Object.assign(card, { status: "mergeable", pr: { number: card.issue, ci: "passing" }, head: "sha" })
  await tick(state, io)
  for (const card of cards) card.approvedHead = "sha"
  await tick(state, io)
  assert.equal(events.filter((e) => e.startsWith("review")).length, 2)
  assert.equal(events.filter((e) => e.startsWith("merge")).length, 0)
  state.mode = "auto"
  cards[0]!.head = "changed"
  await tick(state, io)
  assert.deepEqual(
    events.filter((e) => e.startsWith("merge")),
    ["merge w2"],
  )
})
test("Copilot blocks each new head without consuming an agent review", async () => {
  const { state, io, cards, events } = fixture()
  state.mode = "auto"
  await tick(state, io)
  const card = cards[0]!
  Object.assign(card, { status: "mergeable", pr: { number: 1, ci: "passing" }, head: "one" })
  let ready = false
  io.beforeReview = async () => (ready ? "" : "Waiting for Copilot")
  await tick(state, io)
  assert.equal(state.run?.jobs[0]?.note, "Waiting for Copilot")
  ready = true
  await tick(state, io)
  card.head = "two"
  card.approvedHead = "one"
  ready = false
  await tick(state, io)
  assert.deepEqual(
    events.filter((e) => e.startsWith("review")),
    ["review w1"],
  )
  ready = true
  await tick(state, io)
  await tick(state, io)
  assert.equal(events.filter((e) => e.startsWith("review")).length, 2)
  assert.ok(!events.some((e) => e.startsWith("merge")))
})
test("label removal pauses dispatch, retries stop at cap", async () => {
  const { state, io, cards, events } = fixture()
  state.mode = "auto"
  await tick(state, io)
  cards[0]!.status = "failed"
  for (let n = 0; n < 5; n++) {
    state.run!.jobs[0]!.retryAt = 1
    await tick(state, io)
  }
  assert.equal(events.filter((e) => e === "retry w1").length, 3)
  await tick(state, { ...io, parent: async () => undefined })
  assert.ok(state.paused)
})

test("a PR merged outside the default branch cannot unblock a dependent task", async () => {
  const { state, io, cards } = fixture()
  state.mode = "supervised"
  await tick(state, io)
  for (const card of cards) Object.assign(card, { status: "merged", pr: { number: card.issue, ci: "passing" } })
  await tick(state, { ...io, delivered: async (pr) => pr === 2 })
  assert.equal(state.run?.jobs[2]?.state, "queued")
})
