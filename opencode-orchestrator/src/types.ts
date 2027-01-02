import type { StageName } from "./stages.ts"

export type Activity = "working" | "idle" | "needs_input" | "failed" | "interrupted"

export type ReportState = "done" | "blocked" | "waiting"

export interface Report {
  readonly state: ReportState
  readonly note: string
  readonly at: number
}

export interface Check {
  readonly name: string
  readonly url?: string
}

export interface ReviewThread {
  readonly id: string
  readonly path?: string
  readonly line?: number
  readonly url?: string
  /** Comments by people whose feedback the worker should act on, oldest first. */
  readonly comments: readonly { readonly id: string; readonly author: string; readonly body: string }[]
}

export interface Review {
  readonly id: string
  readonly author: string
  readonly body: string
  readonly url?: string
}

export type CI = "none" | "pending" | "passing" | "failing"

/** What the last poll saw of a pull request. */
export interface PullRequest {
  readonly copilot?: "absent" | "request" | "waiting" | "complete" | "blocked"
  readonly unresolved?: boolean
  readonly number: number
  readonly url: string
  readonly title: string
  readonly state: "open" | "merged" | "closed"
  readonly draft: boolean
  readonly head: string
  readonly branch: string
  readonly base: string
  readonly author: string
  readonly ci: CI
  readonly failed: readonly Check[]
  readonly mergeable: "yes" | "conflicting" | "unknown"
  /** GitHub's own verdict: `blocked` means branch protection still wants something. */
  readonly mergeState: string
  readonly decision: "approved" | "changes_requested" | "review_required" | "none"
  readonly threads: readonly ReviewThread[]
  readonly changes: readonly Review[]
}

export interface Nudge {
  readonly sig: string
  readonly attempts: number
}

export interface Worker {
  readonly id: string
  readonly kind: "worker" | "reviewer"
  readonly projectID: string
  /** Session of the orchestrator that started it. */
  readonly orchestrator: string
  readonly session: string
  readonly title: string
  readonly directory: string
  branch?: string
  readonly base: string
  /** Agent and model of its current step. */
  agent: string
  model?: string
  /** The user named this model, so no step changes it. */
  readonly pinned?: boolean
  stage: StageName
  readonly issue?: { readonly number: number; readonly url: string }
  readonly createdAt: number
  activity: Activity
  /** Permission requests and forms waiting for the user. */
  waiting: string[]
  /** When the current or last turn started, and when it ended. */
  turnAt: number
  idleAt?: number
  /** The current turn only handles PR feedback, so its end is not news for the orchestrator. */
  quiet: boolean
  /** It was asked once this turn to report before it stops. */
  reminded: boolean
  /** Its own background work is still running and will wake it. */
  background: boolean
  report?: Report
  pr?: PullRequest
  /** Reviewers: the PR and commit under review, and the worker that owns it. */
  target?: { readonly number: number; readonly url: string; readonly head: string; readonly worker?: string }
  nudges: Record<string, Nudge>
  /** Things already told to the orchestrator, so each is told once. */
  told: Record<string, string>
  /** Set once the worker was stopped, or its PR ended. */
  ended?: { readonly reason: "merged" | "stopped" | "reviewed"; readonly at: number }
  /** The worktree is gone, so it can't continue. */
  removed?: boolean
  /** Why the worktree of a merged worker is still there. */
  kept?: string
  /** When a commit without any check was first seen. Checks can take a moment to appear. */
  noChecks?: { readonly head: string; readonly at: number }
}

export interface FollowUp {
  readonly id: string
  readonly projectID: string
  readonly orchestrator: string
  readonly due: number
  readonly note: string
}

export type Status =
  | "merged"
  | "stopped"
  | "reviewed"
  | "working"
  | "failed"
  | "needs_input"
  | "blocked"
  | "ci_failed"
  | "conflict"
  | "draft"
  | "changes_requested"
  | "commented"
  | "mergeable"
  | "review_pending"
  | "approved"
  | "pr_open"
  | "waiting"
  | "done"
  | "idle"
  | "fixing"
  | "reviewing"
  | "final_check"

export type Column = "building" | "validating" | "in_review" | "ready" | "done"

export interface Issue {
  readonly number: number
  readonly title: string
  readonly url: string
  readonly state: "open" | "closed"
  readonly author: string
  /** Its author has write access to the repository. */
  readonly trusted: boolean
  readonly body: string
  readonly labels: readonly string[]
  readonly assignees: readonly string[]
  readonly comments: number
  readonly updatedAt: number
}
