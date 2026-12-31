import type { Column, PullRequest, Status, Worker } from "./types.ts"

/** Status is never stored: it is derived from the recorded facts each time it is read. First match wins. */
export function deriveStatus(worker: Worker): Status {
  if (worker.ended) return worker.ended.reason
  if (worker.waiting.length > 0) return "needs_input"
  if (worker.activity === "working") return "working"
  if (worker.activity === "failed") return "failed"
  if (worker.report?.state === "blocked") return "blocked"
  if (worker.pr?.state === "open") return prStatus(worker.pr)
  if (worker.pr?.state === "merged") return "merged"
  if (worker.report?.state === "waiting") return "waiting"
  if (worker.report?.state === "done") return "done"
  return "idle"
}

export function prStatus(pr: PullRequest): Status {
  if (pr.ci === "failing") return "ci_failed"
  if (pr.mergeable === "conflicting") return "conflict"
  if (pr.draft) return "draft"
  if (pr.decision === "changes_requested") return "changes_requested"
  if (pr.threads.length > 0) return "commented"
  if (isReady(pr)) return "mergeable"
  if (pr.decision === "review_required") return "review_pending"
  if (pr.decision === "approved") return "approved"
  return "pr_open"
}

/** Nothing left to do but merge. */
export function isReady(pr: PullRequest): boolean {
  return (
    pr.state === "open" &&
    !pr.draft &&
    (pr.ci === "passing" || pr.ci === "none") &&
    pr.mergeable === "yes" &&
    pr.mergeState !== "BLOCKED" &&
    pr.mergeState !== "BEHIND" &&
    pr.decision !== "changes_requested" &&
    pr.decision !== "review_required" &&
    pr.threads.length === 0
  )
}

/** The worker has stopped and only the user, or the orchestrator, gets it going again. */
export const needsAttention = (status: Status) =>
  status === "needs_input" || status === "blocked" || status === "failed" || status === "idle"

/** The status with what the plugin itself is doing about the PR, which the worker's own facts don't show. */
export function displayStatus(worker: Worker, underReview: boolean): Status {
  const status = deriveStatus(worker)
  if (worker.kind === "reviewer") return status === "working" ? "reviewing" : status
  if (worker.pr?.state !== "open" || worker.ended) return status
  if (status === "working") return worker.stage === "ready" ? "final_check" : worker.stage === "validating" ? "fixing" : status
  if (underReview && !needsAttention(status)) return "reviewing"
  return status
}

/** Where a task stands. Validating is the plugin's own loop of checks, fixes and reviews; In review is a person's turn. */
export function columnOf(worker: Worker, underReview = false): Column {
  if (worker.ended) return "done"
  if (worker.kind === "reviewer") return "validating"
  const { pr } = worker
  if (pr?.state === "merged") return "done"
  if (pr?.state !== "open") return worker.report?.state === "done" && worker.activity !== "working" ? "ready" : "building"
  if (worker.activity === "working" && worker.stage !== "ready") return worker.stage === "validating" ? "validating" : "building"
  if (underReview || pr.draft || pr.ci === "failing" || pr.ci === "pending" || pr.mergeable === "conflicting") return "validating"
  return isReady(pr) ? "ready" : "in_review"
}

export const COLUMNS: readonly { readonly column: Column; readonly title: string }[] = [
  { column: "building", title: "Building" },
  { column: "validating", title: "Validating" },
  { column: "in_review", title: "In review" },
  { column: "ready", title: "Ready" },
  { column: "done", title: "Done" },
]

/** Ids of the workers whose PR a reviewer is reading right now. */
export const underReview = (workers: readonly Worker[]) =>
  new Set(workers.flatMap((item) => (item.kind === "reviewer" && !item.ended && item.target?.worker ? [item.target.worker] : [])))
