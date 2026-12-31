import type { Options } from "./options.ts"

/** The steps a task goes through, as in agent-orchestrator's board. */
export const STAGES = ["building", "validating", "review", "ready"] as const
export type StageName = (typeof STAGES)[number]

export interface Stage {
  /** Id of an OpenCode agent. Unset means the plugin's own. */
  readonly agent?: string
  /** `provider/model` or `provider/model#variant`. */
  readonly model?: string
}

/** What can be changed while OpenCode runs. Kept per project, and starts from the plugin options. */
export interface Settings {
  readonly stages: Readonly<Record<StageName, Stage>>
  /** Review every PR without asking first. */
  readonly autoReview: boolean
  /** Look at a PR once more before it is called ready. */
  readonly finalCheck: boolean
}

export function parseModel(ref: string | undefined) {
  if (!ref) return undefined
  const slash = ref.indexOf("/")
  if (slash < 1 || slash === ref.length - 1) throw new Error(`Model "${ref}" must look like provider/model`)
  const [id, variant] = ref.slice(slash + 1).split("#") as [string, string | undefined]
  return { providerID: ref.slice(0, slash), id, ...(variant ? { variant } : {}) }
}

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined)

export function parseStage(value: any): Stage {
  const agent = text(value?.agent)
  const model = text(value?.model)
  parseModel(model)
  return { ...(agent ? { agent } : {}), ...(model ? { model } : {}) }
}

export function parseSettings(value: any, options: Pick<Options, "stages" | "autoReview" | "finalCheck">): Settings {
  const from = value ?? {}
  return {
    stages: Object.fromEntries(
      STAGES.map((name) => [name, from.stages ? parseStage(from.stages[name]) : options.stages[name]]),
    ) as Record<StageName, Stage>,
    autoReview: typeof from.autoReview === "boolean" ? from.autoReview : options.autoReview,
    finalCheck: typeof from.finalCheck === "boolean" ? from.finalCheck : options.finalCheck,
  }
}

/** Who works on a step. The worker's later steps fall back to what builds; a reviewer has its own defaults. */
export function resolveStage(settings: Settings, name: StageName): Stage {
  const own = settings.stages[name]
  if (name === "building" || name === "review") return own
  return { agent: own.agent ?? settings.stages.building.agent, model: own.model ?? settings.stages.building.model }
}
