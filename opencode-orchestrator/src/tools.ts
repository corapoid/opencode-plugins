import type { Plugin } from "@opencode/plugin"
import { makeRoleOf, type Role } from "./agents.ts"
import type { Engine } from "./engine.ts"
import { COLUMNS, columnOf, displayStatus, needsAttention, underReview } from "./status.ts"
import type { FollowUp, Worker } from "./types.ts"

const text = (description: string) => ({ type: "string", minLength: 1, description }) as const
const object = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: "object", properties, required, additionalProperties: false }) as any

export const TOOLS: Record<string, Role> = {
  fleet_status: "orchestrator",
  fleet_spawn: "orchestrator",
  fleet_send: "orchestrator",
  fleet_inspect: "orchestrator",
  fleet_stop: "orchestrator",
  fleet_review: "orchestrator",
  fleet_merge: "orchestrator",
  fleet_follow_up: "orchestrator",
  fleet_report: "worker",
  fleet_submit_review: "reviewer",
}

export function describeFleet(workers: readonly Worker[], followUps: readonly FollowUp[] = [], now = Date.now()) {
  const lines: string[] = []
  const reviewing = underReview(workers)
  for (const { column, title } of COLUMNS) {
    const inColumn = workers.filter((worker) => columnOf(worker, reviewing.has(worker.id)) === column)
    // Old finished work is history, not status.
    const shown = column === "done" ? inColumn.slice(-5) : inColumn
    if (shown.length === 0) continue
    lines.push(`${title}:`)
    for (const worker of shown) {
      const status = displayStatus(worker, reviewing.has(worker.id))
      const attention = !worker.ended && needsAttention(status) ? " (needs attention)" : ""
      const issue = worker.issue ? `, issue #${worker.issue.number}` : ""
      const pr = worker.pr ? `, PR ${worker.pr.url} (CI ${worker.pr.ci})` : ""
      lines.push(`- ${worker.id} ${worker.title}: ${status}${attention}${worker.branch ? `, ${worker.branch}` : ""}${issue}${pr}`)
      if (worker.report && column !== "done") lines.push(`  ${worker.report.state}: ${worker.report.note}`)
      if (worker.kept) lines.push(`  worktree kept at ${worker.directory}: ${worker.kept}`)
    }
  }
  for (const item of followUps)
    lines.push(`Follow-up ${item.id} in ${Math.max(0, Math.round((item.due - now) / 60_000))} min: ${item.note}`)
  return lines.length > 0 ? lines.join("\n") : "The fleet is empty."
}

export async function registerTools(ctx: Plugin.Context, engine: Engine) {
  const roleOf = makeRoleOf(engine)
  await ctx.tool.transform((editor) => {
    const add = (
      name: string,
      description: string,
      input: any,
      execute: (input: any, context: { sessionID: any; agent: any; messageID: any; id: any }) => Promise<string>,
    ) =>
      editor.add({
        name,
        description,
        input,
        options: { codemode: false },
        execute: async (args: any, context: any) => {
          if ((await roleOf(context.sessionID, context.agent)) !== TOOLS[name]) throw new Error(`${name} is not for the ${context.agent} agent.`)
          return { content: await execute(args, context) }
        },
      } as any)
    const ask = (context: any, action: string, resource: string) =>
      ctx.permission.assert({
        sessionID: context.sessionID,
        agent: context.agent,
        source: { type: "tool", messageID: context.messageID, id: context.id },
        action,
        resources: [resource],
      })

    add("fleet_status", "List workers, reviewers, their PRs and your follow-ups.", object({}), async () =>
      describeFleet(await engine.store.workers(), await engine.store.followUps()),
    )
    add(
      "fleet_spawn",
      "Start a worker in its own git worktree and branch. It wakes you when it is done or blocked. It knows only the task text.",
      object(
        {
          title: text("Short label, three to six words"),
          task: text("Complete brief: goal, relevant files, constraints, what done looks like, how to check it"),
          model: text("provider/model, only when the user named one"),
          base: text("Branch to start from. Defaults to the default branch on origin"),
          pr: text("Number or URL of an existing PR to continue instead of starting a new branch"),
          issue: { type: "integer", minimum: 1, description: "Number of the GitHub issue this resolves, so the board links them" },
        },
        ["title", "task"],
      ),
      async (args, context) => {
        const worker = await engine.spawn({ ...args, orchestrator: context.sessionID })
        return `Started ${worker.id} on ${worker.branch} in ${worker.directory}.`
      },
    )
    add(
      "fleet_send",
      "Send a message to a worker: an answer, a correction or more work. Also restarts a stopped worker.",
      object({ worker: text("Worker id, such as w3"), message: text("The message") }, ["worker", "message"]),
      async (args) => {
        const worker = await engine.send(args.worker, args.message)
        return `Sent to ${worker.id}.`
      },
    )
    add(
      "fleet_inspect",
      "Look at one worker: status, report, PR problems and its latest reply.",
      object({ worker: text("Worker id") }, ["worker"]),
      async (args) => {
        const worker = await engine.store.worker(args.worker)
        if (!worker) throw new Error(`There is no worker "${args.worker}".`)
        return [
          describeFleet([worker]),
          `Session: ${worker.session}`,
          `Worktree: ${worker.removed ? "removed" : worker.directory}`,
          `Base: ${worker.base}`,
          ...(worker.pr
            ? [
                `Failing checks: ${worker.pr.failed.map((check) => check.name).join(", ") || "none"}`,
                `Unresolved review threads: ${worker.pr.threads.length}, conflicts: ${worker.pr.mergeable}, review: ${worker.pr.decision}`,
              ]
            : []),
          `Latest reply:\n${(await engine.lastReply(worker.session)) || "(none)"}`,
        ].join("\n")
      },
    )
    add(
      "fleet_stop",
      "Stop a worker. Its worktree and branch stay, unless discard is true, which deletes the worktree with any uncommitted work after the user confirms.",
      object({ worker: text("Worker id"), discard: { type: "boolean" } }, ["worker"]),
      async (args, context) => {
        if (args.discard) await ask(context, "fleet_discard", args.worker)
        const worker = await engine.stop(args.worker, args.discard === true)
        return `Stopped ${worker.id}.${args.discard ? " Its worktree is gone; its branch is still there." : ""}`
      },
    )
    add(
      "fleet_review",
      "Start a reviewer on a PR. It posts its review on GitHub from the user's account. Only when the user asked for or agreed to a review of this PR.",
      object(
        {
          subject: text("Worker id, or PR number or URL"),
          model: text("provider/model, only when the user named one"),
          focus: text("What to pay special attention to"),
        },
        ["subject"],
      ),
      async (args, context) => {
        const reviewer = await engine.startReview({ ...args, orchestrator: context.sessionID })
        return `Started ${reviewer.id} on ${reviewer.target!.url}.`
      },
    )
    add(
      "fleet_merge",
      "Merge a worker's PR once it is ready. Only when the user asked for it. The user confirms it.",
      object({ worker: text("Worker id") }, ["worker"]),
      async (args, context) => {
        const worker = await engine.store.worker(args.worker)
        await ask(context, "fleet_merge", worker?.pr?.url ?? args.worker)
        return `Merged ${(await engine.merge(args.worker)).url}.`
      },
    )
    add(
      "fleet_follow_up",
      "Wake yourself later with a note, or cancel an earlier follow-up by id.",
      object({
        minutes: { type: "number", minimum: 1, maximum: 10_080 },
        note: text("What to check"),
        cancel: text("Id of the follow-up to cancel"),
      }),
      async (args, context) => {
        if (args.cancel) return (await engine.store.removeFollowUp(args.cancel)) ? "Cancelled." : "There is no such follow-up."
        if (!args.minutes || !args.note) throw new Error("A new follow-up needs minutes and note.")
        return `Set ${(await engine.followUp(context.sessionID, args.minutes, args.note)).id}.`
      },
    )
    add(
      "fleet_report",
      "Report to the orchestrator: done, blocked, or waiting on something that takes long.",
      object(
        {
          state: { type: "string", enum: ["done", "blocked", "waiting"] },
          note: text("What changed, how it was checked, what failed or is risky, or what you need"),
          pr: text("URL of the PR you opened"),
        },
        ["state", "note"],
      ),
      async (args, context) => {
        const problem = await engine.report(context.sessionID, args.state, args.note, args.pr)
        return problem ? `Reported, but the PR could not be linked: ${problem}` : "Reported."
      },
    )
    add(
      "fleet_submit_review",
      "Submit your review. It is posted on the PR, and required changes go to the worker that owns it. Call it once.",
      object(
        {
          verdict: { type: "string", enum: ["approve", "changes"] },
          summary: text("What you looked at, what you found and what you could not check"),
          comments: {
            type: "array",
            items: object(
              { path: text("File, relative to the repository"), line: { type: "integer", minimum: 1 }, body: text("The finding") },
              ["path", "line", "body"],
            ),
          },
        },
        ["verdict", "summary"],
      ),
      async (args, context) =>
        `Posted ${await engine.submitReview(context.sessionID, { ...args, comments: args.comments ?? [] })}. You are done.`,
    )
  })
  // Other agents don't need to see tools they can't use.
  await ctx.session.hook("context", async (event) => {
    const role = await roleOf(event.sessionID, event.agent)
    for (const [name, owner] of Object.entries(TOOLS)) if (owner !== role) delete event.tools[name]
  })
}
