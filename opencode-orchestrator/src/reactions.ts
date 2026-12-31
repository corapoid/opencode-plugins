import type { Nudge, PullRequest } from "./types.ts"

export interface Reaction {
  /** One slot per condition, so none hides another. */
  readonly key: string
  /** What was seen. The same condition with the same signature is sent once. */
  readonly sig: string
  readonly text: string
}

const quote = (body: string) =>
  body
    .slice(0, 4000)
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n")

/** What a worker has to be told about its PR. Text from GitHub is quoted, so it reads as data. */
export function reactionsFor(pr: PullRequest): Reaction[] {
  if (pr.state !== "open") return []
  const name = `PR #${pr.number}`
  const out: Reaction[] = []
  if (pr.ci === "failing" && pr.failed.length > 0) {
    out.push({
      key: "ci",
      sig: `${pr.head}:${pr.failed.map((check) => check.name).sort().join(",")}`,
      text: [
        `CI is failing on ${name} at ${pr.head.slice(0, 8)}. Read the logs, fix the cause and push.`,
        ...pr.failed.map((check) => `- ${check.name}${check.url ? `: ${check.url}` : ""}`),
      ].join("\n"),
    })
  }
  if (pr.mergeable === "conflicting") {
    out.push({
      key: "conflict",
      sig: "conflicting",
      text: `${name} has merge conflicts. Rebase onto origin/${pr.base}, resolve them and push with --force-with-lease.`,
    })
  }
  for (const review of pr.changes) {
    if (!review.body.trim()) continue
    out.push({
      key: `review:${review.id}`,
      sig: review.id,
      text: `${review.author} requested changes on ${name}:\n${quote(review.body)}`,
    })
  }
  for (const thread of pr.threads) {
    const last = thread.comments.at(-1)
    if (!last) continue
    const where = thread.path ? ` on ${thread.path}${thread.line ? `:${thread.line}` : ""}` : ""
    out.push({
      key: `thread:${thread.id}`,
      sig: last.id,
      text: [
        `Unresolved review comment${where} (${name}${thread.url ? `, ${thread.url}` : ""}):`,
        ...thread.comments.map((comment) => `${comment.author}:\n${quote(comment.body)}`),
      ].join("\n"),
    })
  }
  return out
}

/** Splits reactions into those to send now and those that were tried too often. */
export function dueReactions(reactions: readonly Reaction[], seen: Readonly<Record<string, Nudge>>, max: number) {
  const send: Reaction[] = []
  const stuck: Reaction[] = []
  for (const reaction of reactions) {
    const before = seen[reaction.key]
    if (before?.sig === reaction.sig) continue
    if ((before?.attempts ?? 0) >= max) stuck.push(reaction)
    else send.push(reaction)
  }
  return { send, stuck }
}

/** Drops conditions that are definitely over, so they are told again if they come back. */
export function rearm(seen: Readonly<Record<string, Nudge>>, pr: PullRequest): Record<string, Nudge> {
  const next = { ...seen }
  // GitHub reports "unknown" while it computes mergeability, which proves nothing.
  if (pr.mergeable === "yes") delete next.conflict
  if (pr.ci === "passing") delete next.ci
  return next
}
