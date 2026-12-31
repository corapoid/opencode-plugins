import { describe, expect, test } from "bun:test"
import { roleEffect } from "../src/agents.ts"
import { parseIssue, parsePull, parsePullURL, REVIEW_MARKER } from "../src/github.ts"
import { parseOptions } from "../src/options.ts"
import { issuePrompt } from "../src/prompts.ts"
import { dueReactions, reactionsFor, rearm } from "../src/reactions.ts"
import { parseModel, parseSettings, resolveStage } from "../src/stages.ts"
import { columnOf, deriveStatus, displayStatus, isReady } from "../src/status.ts"
import type { PullRequest, Worker } from "../src/types.ts"

const pr = (over: Partial<PullRequest> = {}): PullRequest => ({
  number: 7, url: "https://github.com/a/b/pull/7", title: "t", state: "open", draft: false, head: "abc123456", branch: "fleet/w1",
  base: "main", author: "me", ci: "passing", failed: [], mergeable: "yes", mergeState: "CLEAN", decision: "none", threads: [], changes: [], ...over,
})
const worker = (over: Partial<Worker> = {}): Worker => ({
  id: "w1", kind: "worker", projectID: "p", orchestrator: "ses_o", session: "ses_w", title: "t", directory: "/w", base: "main", agent: "fleet-worker", stage: "building",
  createdAt: 0, activity: "idle", waiting: [], turnAt: 0, quiet: false, reminded: false, background: false, nudges: {}, told: {}, ...over,
})
const node = (over: any = {}) => ({
  number: 7, url: "u", title: "t", state: "OPEN", isDraft: false, headRefOid: "h", headRefName: "b", baseRefName: "main",
  mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", reviewDecision: null, author: { login: "me" }, commits: { nodes: [{ commit: {} }] }, ...over,
})
const thread = (author: string, association: string, body = "fix", type = "User") => ({
  id: "t1", isResolved: false, isOutdated: false, path: "a.ts", line: 3,
  comments: { nodes: [{ id: "c1", body, url: "cu", authorAssociation: association, author: { login: author, __typename: type } }] },
})

describe("status", () => {
  test("first matching fact wins", () => {
    expect(deriveStatus(worker({ activity: "working", pr: pr({ ci: "failing" }) }))).toBe("working")
    expect(deriveStatus(worker({ activity: "working", waiting: ["x"] }))).toBe("needs_input")
    expect(deriveStatus(worker({ pr: pr({ ci: "failing", decision: "changes_requested" }) }))).toBe("ci_failed")
    expect(deriveStatus(worker({ pr: pr() }))).toBe("mergeable")
    expect(deriveStatus(worker({ report: { state: "blocked", note: "", at: 1 }, pr: pr() }))).toBe("blocked")
    expect(deriveStatus(worker({ report: { state: "done", note: "", at: 1 } }))).toBe("done")
    expect(deriveStatus(worker({ ended: { reason: "merged", at: 1 }, activity: "working" }))).toBe("merged")
  })
  test("ready needs every condition", () => {
    expect(isReady(pr())).toBe(true)
    for (const over of [{ ci: "pending" }, { ci: "failing" }, { draft: true }, { mergeable: "unknown" }, { decision: "review_required" }, { mergeState: "BLOCKED" }, { mergeState: "BEHIND" }, { state: "closed" }] as const)
      expect(isReady(pr(over))).toBe(false)
  })
})

describe("columns", () => {
  const at = (over: Partial<Worker>, reviewing = false) => columnOf(worker(over), reviewing)
  test("follow the PR", () => {
    expect(at({ activity: "working" })).toBe("building")
    expect(at({ activity: "idle", report: { state: "blocked", note: "", at: 1 } })).toBe("building")
    expect(at({ pr: pr({ draft: true }) })).toBe("validating")
    expect(at({ pr: pr({ ci: "pending" }) })).toBe("validating")
    expect(at({ pr: pr({ ci: "failing" }) })).toBe("validating")
    expect(at({ pr: pr({ decision: "review_required" }) })).toBe("in_review")
    expect(at({ pr: pr() })).toBe("ready")
    expect(at({ pr: pr() }, true)).toBe("validating")
    expect(at({ pr: pr(), ended: { reason: "merged", at: 1 } })).toBe("done")
    expect(at({ report: { state: "done", note: "", at: 1 } })).toBe("ready")
  })
  test("a working worker stays in its step's column", () => {
    expect(at({ activity: "working", stage: "building", pr: pr() })).toBe("building")
    expect(at({ activity: "working", stage: "validating", pr: pr({ ci: "failing" }) })).toBe("validating")
    expect(at({ activity: "working", stage: "ready", pr: pr() })).toBe("ready")
    expect(displayStatus(worker({ activity: "working", stage: "validating", pr: pr() }), false)).toBe("fixing")
    expect(displayStatus(worker({ activity: "working", stage: "ready", pr: pr() }), false)).toBe("final_check")
    expect(displayStatus(worker({ pr: pr() }), true)).toBe("reviewing")
  })
})

describe("steps", () => {
  const options = parseOptions({ workerModel: "a/old", stages: { review: { agent: "critic" } } })
  test("saved settings win over options, and an emptied field means the default", () => {
    expect(parseSettings(undefined, options).stages).toMatchObject({ building: { model: "a/old" }, review: { agent: "critic" } })
    const saved = parseSettings({ stages: { building: { model: "" }, ready: { agent: "x" } }, finalCheck: true }, options)
    expect(saved.stages.building).toEqual({})
    expect(saved.stages.review).toEqual({})
    expect(saved.finalCheck).toBe(true)
    expect(() => parseSettings({ stages: { building: { model: "nope" } } }, options)).toThrow()
  })
  test("later steps of the worker fall back to building, the review does not", () => {
    const settings = parseSettings({ stages: { building: { agent: "build", model: "a/b" }, validating: { model: "c/d" } } }, options)
    expect(resolveStage(settings, "validating")).toEqual({ agent: "build", model: "c/d" })
    expect(resolveStage(settings, "ready")).toEqual({ agent: "build", model: "a/b" })
    expect(resolveStage(settings, "review")).toEqual({})
  })
})

describe("reactions", () => {
  test("each condition is told on its own, once", () => {
    const found = reactionsFor(pr({ ci: "failing", failed: [{ name: "test" }], mergeable: "conflicting" }))
    expect(found.map((item) => item.key)).toEqual(["ci", "conflict"])
    const seen = { ci: { sig: found[0]!.sig, attempts: 1 } }
    expect(dueReactions(found, seen, 3).send.map((item) => item.key)).toEqual(["conflict"])
  })
  test("gives up after the limit, and a pass resets it", () => {
    const failing = pr({ ci: "failing", failed: [{ name: "test" }], head: "new" })
    const seen = { ci: { sig: "old", attempts: 3 } }
    expect(dueReactions(reactionsFor(failing), seen, 3)).toMatchObject({ send: [], stuck: [{ key: "ci" }] })
    expect(rearm(seen, pr())).toEqual({})
    expect(rearm({ conflict: { sig: "conflicting", attempts: 1 } }, pr({ mergeable: "unknown" }))).toHaveProperty("conflict")
  })
  test("quotes what people wrote", () => {
    const text = reactionsFor(pr({ changes: [{ id: "r", author: "ann", body: "one\ntwo" }] }))[0]!.text
    expect(text).toContain("> one\n> two")
  })
})

describe("GitHub", () => {
  test("only people with write access and trusted bots reach a worker", () => {
    const count = (item: any, bots: string[] = []) => parsePull(node({ reviewThreads: { nodes: [item] } }), bots).threads.length
    expect(count(thread("ann", "MEMBER"))).toBe(1)
    expect(count(thread("stranger", "NONE"))).toBe(0)
    expect(count(thread("stranger", "CONTRIBUTOR"))).toBe(0)
    expect(count(thread("me", "OWNER"))).toBe(0)
    expect(count(thread("ann", "MEMBER", `x ${REVIEW_MARKER}`))).toBe(0)
    expect(count(thread("lint", "NONE", "x", "Bot"))).toBe(0)
    expect(count(thread("lint", "NONE", "x", "Bot"), ["lint"])).toBe(1)
  })
  test("reads CI from the rollup", () => {
    const ci = (rollup: any) => parsePull(node({ commits: { nodes: [{ commit: { statusCheckRollup: rollup } }] } }), []).ci
    expect(ci(null)).toBe("none")
    expect(ci({ state: "PENDING", contexts: { nodes: [] } })).toBe("pending")
    expect(ci({ state: "PENDING", contexts: { nodes: [{ name: "x", conclusion: "FAILURE" }] } })).toBe("failing")
    expect(ci({ state: "SUCCESS", contexts: { nodes: [{ name: "x", conclusion: "SUCCESS" }] } })).toBe("passing")
  })
  test("an issue reaches a worker as quoted material", () => {
    const issue = parseIssue({ number: 4, title: "Bug", url: "iu", state: "OPEN", body: "steps", updatedAt: "2026-01-01T00:00:00Z", authorAssociation: "NONE", author: { login: "x\">y" }, labels: { nodes: [{ name: "bug" }] } })
    expect(issue).toMatchObject({ number: 4, state: "open", trusted: false, labels: ["bug"], assignees: [], comments: 0 })
    expect(issuePrompt(issue, "pr")).toContain('<issue author="xy">')
    expect(issuePrompt(issue, "pr")).toContain("Fixes #4")
    expect(issuePrompt(issue, "branch")).not.toContain("Fixes #4")
  })
  test("reads PR links", () => {
    expect(parsePullURL("https://github.com/a/b/pull/12/files")).toEqual({ owner: "a", name: "b", number: 12 })
    expect(parsePullURL("https://github.com/a/b/issues/12")).toBeUndefined()
  })
})

describe("roles", () => {
  test("the orchestrator reads but does not change", () => {
    expect(roleEffect("orchestrator", "edit", ["a.ts"])).toBe("deny")
    expect(roleEffect("orchestrator", "shell", ["git status"])).toBe("allow")
    expect(roleEffect("orchestrator", "shell", ["git push origin x"])).toBe("deny")
    expect(roleEffect("orchestrator", "shell", ["rm -rf x"])).toBe("ask")
    expect(roleEffect("orchestrator", "shell", ["git status", "git commit -m x"])).toBe("deny")
    expect(roleEffect("orchestrator", "subagent", ["general"])).toBe("deny")
    expect(roleEffect("orchestrator", "subagent", ["explore"])).toBe("allow")
  })
  test("the reviewer only reads", () => {
    expect(roleEffect("reviewer", "edit", ["a.ts"])).toBe("deny")
    expect(roleEffect("reviewer", "shell", ["npm test"])).toBe("deny")
    expect(roleEffect("reviewer", "shell", ["git diff origin/main...HEAD"])).toBe("allow")
    expect(roleEffect("reviewer", "shell", ["git diff --output=a.ts"])).toBe("deny")
  })
  test("a worker does not merge or force-push", () => {
    expect(roleEffect("worker", "shell", ["gh pr merge 3"])).toBe("deny")
    expect(roleEffect("worker", "shell", ["git push --force"])).toBe("deny")
    expect(roleEffect("worker", "shell", ["git push --force-with-lease"])).toBeUndefined()
  })
})

test("options", () => {
  expect(parseOptions({ pollSeconds: -5, publish: "x" })).toMatchObject({ pollSeconds: 1, publish: "pr" })
  expect(parseModel("a/b/c#high")).toEqual({ providerID: "a", id: "b/c", variant: "high" })
  expect(() => parseModel("nope")).toThrow()
})
