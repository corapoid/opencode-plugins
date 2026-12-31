import { parseStage, STAGES, type Stage, type StageName } from "./stages.ts"

export interface Options {
  /** Seconds between two looks at the open PRs. */
  readonly pollSeconds: number
  /** Workers and reviewers running at the same time, per project. */
  readonly maxRunning: number
  /** How often one kind of PR feedback goes to a worker before the orchestrator is told instead. */
  readonly maxFixAttempts: number
  /** `pr` opens a pull request, `draft` a draft one, `branch` keeps the work in a local branch. */
  readonly publish: "pr" | "draft" | "branch"
  readonly branchPrefix: string
  /** Agent and model per step. The board's settings override it per project. */
  readonly stages: Readonly<Record<StageName, Stage>>
  /** `provider/model` or `provider/model#variant`. Unset means the session's default. */
  readonly orchestratorModel?: string
  /** Review every worker PR without asking first. */
  readonly autoReview: boolean
  /** Have the worker look at its PR once more before it is called ready. */
  readonly finalCheck: boolean
  /** Remove the worktree of a merged worker, unless it has uncommitted or unpushed work. */
  readonly cleanup: boolean
  readonly mergeMethod: "squash" | "merge" | "rebase"
  /** Bots whose review comments go to workers, by login. People need write access to the repository. */
  readonly trustedBots: readonly string[]
  readonly gh: string
}

const number = (value: unknown, fallback: number, min: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(min, value) : fallback
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined)
const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T) =>
  allowed.includes(value as T) ? (value as T) : fallback

/** `workerModel` and `reviewerModel` are the older names for the model of two steps. */
const stage = (input: Readonly<Record<string, unknown>>, name: StageName): Stage => {
  const old = name === "building" ? text(input.workerModel) : name === "review" ? text(input.reviewerModel) : undefined
  return { ...(old ? { model: old } : {}), ...parseStage((input.stages as any)?.[name]) }
}

export function parseOptions(input: Readonly<Record<string, unknown>> = {}): Options {
  return {
    pollSeconds: number(input.pollSeconds, 30, 1),
    maxRunning: number(input.maxRunning, 5, 1),
    maxFixAttempts: number(input.maxFixAttempts, 3, 1),
    publish: oneOf(input.publish, ["pr", "draft", "branch"], "pr"),
    branchPrefix: text(input.branchPrefix) ?? "fleet/",
    stages: Object.fromEntries(STAGES.map((name) => [name, stage(input, name)])) as Record<StageName, Stage>,
    orchestratorModel: text(input.orchestratorModel),
    autoReview: input.autoReview === true,
    finalCheck: input.finalCheck === true,
    cleanup: input.cleanup !== false,
    mergeMethod: oneOf(input.mergeMethod, ["squash", "merge", "rebase"], "squash"),
    trustedBots: Array.isArray(input.trustedBots) ? input.trustedBots.filter((bot) => typeof bot === "string") : [],
    gh: text(input.gh) ?? "gh",
  }
}
