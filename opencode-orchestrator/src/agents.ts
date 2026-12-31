import type { Plugin } from "@opencode/plugin"
import { AGENT, type Engine } from "./engine.ts"
import type { Options } from "./options.ts"
import { ORCHESTRATOR, REVIEWER, workerPrompt } from "./prompts.ts"
import { parseModel } from "./stages.ts"

type Rule = { action: string; resource: string; effect: "allow" | "deny" | "ask" }
const rule = (effect: Rule["effect"], action: string, ...resources: string[]): Rule[] =>
  (resources.length > 0 ? resources : ["*"]).map((resource) => ({ action, resource, effect }))

const READ_GIT = ["git status *", "git log *", "git show *", "git diff *", "git blame *", "git merge-base *", "git rev-parse *", "git ls-files *"]
const READ_GH = ["gh pr view *", "gh pr list *", "gh pr diff *", "gh pr checks *", "gh issue view *", "gh issue list *", "gh run view *", "gh run list *"]
// These read commands can write a file, and with it change code.
const WRITES = ["git * --output*", "git * > *", "gh * > *"]

export const RULES = {
  orchestrator: [
    ...rule("deny", "edit"),
    ...rule("ask", "shell"),
    ...rule("allow", "shell", ...READ_GIT, ...READ_GH),
    ...rule("ask", "shell", ...WRITES),
    ...rule("deny", "shell", "git commit *", "git push *", "gh pr merge *", "gh pr create *"),
    ...rule("deny", "subagent"),
    ...rule("allow", "subagent", "explore"),
    ...rule("ask", "fleet_merge"),
    ...rule("ask", "fleet_discard"),
    ...rule("allow", "question"),
  ],
  worker: [
    // Nobody watches this session: questions go to the orchestrator with fleet_report.
    ...rule("deny", "question"),
    ...rule("allow", "fleet_report"),
    ...rule("deny", "shell", "gh pr merge *", "git push --force", "git push --force *", "git push -f *", "git push * --force", "git push * -f"),
  ],
  reviewer: [
    ...rule("deny", "*"),
    ...rule("allow", "read"),
    ...rule("ask", "read", "*.env", "*.env.*"),
    ...rule("allow", "glob"),
    ...rule("allow", "grep"),
    ...rule("allow", "shell", ...READ_GIT, ...READ_GH),
    ...rule("deny", "shell", ...WRITES),
    ...rule("allow", "fleet_submit_review"),
  ],
} satisfies Record<string, Rule[]>

const matches = (pattern: string, value: string) => {
  const source = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, "[\\s\\S]*")
    .replace(/\?/g, "[\\s\\S]")
  // As in OpenCode, "git status *" also matches "git status".
  return new RegExp(`^${source.endsWith(" [\\s\\S]*") ? `${source.slice(0, -8)}(?: [\\s\\S]*)?` : source}$`).test(value)
}

/** What a role's own rules say. The last match wins, and undefined means they say nothing. */
export function roleEffect(role: keyof typeof RULES, action: string, resources: readonly string[]) {
  const effects = (resources.length > 0 ? resources : ["*"]).map(
    (resource) => RULES[role].findLast((item) => matches(item.action, action) && matches(item.resource, resource))?.effect,
  )
  return effects.includes("deny") ? "deny" : effects.includes("ask") ? "ask" : effects.find(Boolean)
}

export type Role = keyof typeof RULES

const ROLES: Record<string, Role> = {
  [AGENT.orchestrator]: "orchestrator",
  [AGENT.worker]: "worker",
  [AGENT.reviewer]: "reviewer",
}

/**
 * A step can use any agent of the user's, so what a session may do follows from its place in the fleet and not from
 * the name of its agent.
 */
export const makeRoleOf = (engine: Engine) => async (sessionID: string, agent?: string): Promise<Role | undefined> =>
  agent === AGENT.orchestrator ? "orchestrator" : ((await engine.store.bySession(sessionID))?.kind ?? (agent ? ROLES[agent] : undefined))

/** Agents of the user's own know nothing of the fleet: they get its rules beside their own instructions. */
export async function instructForeignAgents(ctx: Plugin.Context, engine: Engine, options: Options) {
  const roleOf = makeRoleOf(engine)
  await ctx.session.hook("context", async (event) => {
    if (ROLES[event.agent]) return
    const role = await roleOf(event.sessionID, event.agent)
    if (role) event.system.push({ type: "text", text: role === "reviewer" ? REVIEWER : workerPrompt(options) })
  })
}

export async function registerAgents(ctx: Plugin.Context, engine: Engine, options: Options) {
  const roleOf = makeRoleOf(engine)
  await ctx.agent.transform((editor) => {
    editor.update(AGENT.orchestrator, (agent) => {
      agent.name = "Orchestrator" as typeof agent.name
      agent.description = "Plans the work, runs a fleet of workers in their own worktrees and follows their PRs to merge."
      agent.mode = "primary"
      agent.instructions = ORCHESTRATOR
      const model = parseModel(options.orchestratorModel)
      if (model) agent.model = model as typeof agent.model
      agent.permissions.push(...RULES.orchestrator)
    })
    editor.update(AGENT.worker, (agent) => {
      agent.name = "Fleet worker" as typeof agent.name
      agent.description = "Works on one task of the fleet in its own worktree."
      agent.mode = "primary"
      agent.hidden = true
      agent.instructions = workerPrompt(options)
      agent.permissions.push(...RULES.worker)
    })
    editor.update(AGENT.reviewer, (agent) => {
      agent.name = "Fleet reviewer" as typeof agent.name
      agent.description = "Reviews one pull request without changing anything."
      agent.mode = "primary"
      agent.hidden = true
      agent.instructions = REVIEWER
      agent.permissions.push(...RULES.reviewer)
    })
  })
  // The user's own rules are added after an agent's and the last match wins, so a broad "allow" would lift the limits
  // that make a role what it is. These hold regardless.
  await ctx.permission.hook("evaluate", async (event) => {
    const role = await roleOf(event.sessionID, event.agent)
    if (!role) return
    const effect = roleEffect(role, event.action, event.resources)
    if (effect === "deny") {
      event.effect = "deny"
      event.message = role === "orchestrator" ? "The orchestrator may not do this." : `A fleet ${role} may not do this.`
    } else if (event.action === "fleet_merge" || event.action === "fleet_discard") event.effect = "ask"
    // Nobody would answer a question about the plugin's own tools.
    else if (effect === "allow" && event.action.startsWith("fleet_")) event.effect = "allow"
  })
}
