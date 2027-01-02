import { available, defaults, parsePlan, quality, safe, type Job, type Policy } from "./plan.ts"

export type Mode = "manual" | "supervised" | "auto"
export type State = {
  mode: Mode
  policy?: Policy
  paused: boolean
  log: string[]
  finished: number[]
  failures: number
  next: number
  repo?: string
  account?: string
  run?: {
    parent: number
    title: string
    started: number
    jobs: Job[]
    planSession?: string
    summary?: string
    sha?: string
    done?: boolean
    checks?: { name: string; conclusion: string }[]
  }
}
export type Card = {
  id: string
  issue?: number
  status: string
  column: string
  session: string
  head?: string
  approvedHead?: string
  reviewedHead?: string
  reviewer?: string
  pr?: { number: number; ci: string }
}
export type PilotIO = {
  commit: () => Promise<void>
  active: () => boolean
  parent: (id?: number) => Promise<{ number: number; title: string; body: string } | undefined>
  plan: (brief: string) => Promise<{ text: string; session: string }>
  publish: (id: number, job: Job, index: number, jobs: Job[]) => Promise<number>
  link: (parent: number, issue: number) => Promise<void>
  retry: (id: string) => Promise<void>
  cards: () => Promise<Card[]>
  launch: (issue: number) => Promise<string>
  beforeReview: (id: string, head: string, required: boolean) => Promise<string>
  review: (id: string, head: string) => Promise<void>
  delivered?: (pr: number) => Promise<boolean>
  inspect: (pr: number) => Promise<{
    head: string
    files: string[]
    labels: string[]
    checks: { name: string; conclusion: string }[]
    clean: boolean
  }>
  merge: (id: string, head: string) => Promise<void>
  slots: () => number
  qa: (jobs: Job[]) => Promise<{ sha: string; checks: { name: string; conclusion: string }[] }>
  retro: (report: string) => Promise<string>
  report: (parent: number, summary: string) => Promise<void>
}
export const initial = (): State => ({ mode: "manual", paused: false, log: [], finished: [], failures: 0, next: 0 })
export function log(s: State, text: string) {
  if (s.log[0]?.slice(9) === text) return
  s.log.unshift(`${new Date().toISOString().slice(11, 19)} ${text}`)
  s.log = s.log.slice(0, 40)
}
export async function tick(s: State, io: PilotIO) {
  if (!io.active() || s.mode === "manual" || s.paused) return
  const current = s.run?.done ? undefined : s.run
  if (current && Date.now() - current.started > 12 * 3600000) {
    s.paused = true
    log(s, "12h limit reached. Resume to extend.")
    return
  }
  const parent = await io.parent(current?.parent)
  if (!parent) {
    if (current) {
      s.paused = true
      log(s, "Parent closed, unlabelled or no longer trusted.")
    } else log(s, "Watching for factory:autopilot")
    return
  }
  if (!io.active() || (!current && s.finished.includes(parent.number))) return
  const run = (s.run = current ?? { parent: parent.number, title: parent.title, started: Date.now(), jobs: [] })
  if (!run.jobs.length) {
    log(s, `Planning #${parent.number}`)
    await io.commit()
    const plan = await io.plan(JSON.stringify({ title: parent.title, description: parent.body }))
    run.planSession = plan.session
    run.jobs = parsePlan(plan.text)
    if (run.jobs.length < 2) {
      run.jobs = []
      throw Error("Expected at least two vertical slices")
    }
    log(s, `Planned ${run.jobs.length} tasks`)
    await io.commit()
  }
  const jobs = run.jobs
  // Publish in dependency order so each issue can link its prerequisites.
  for (let n = 0; n < 6 && io.active(); n++) {
    const i = jobs.findIndex((j) => !j.linked && j.after.every((dep) => jobs[dep - 1]?.issue))
    if (i < 0) break
    const job = jobs[i]!
    if (!job.issue) {
      job.issue = await io.publish(parent.number, job, i + 1, jobs)
      await io.commit()
    }
    if (!io.active()) return
    await io.link(parent.number, job.issue)
    if (!io.active()) return
    job.linked = true
    log(s, `Created #${job.issue} · ${job.title}`)
    await io.commit()
  }
  if (!io.active()) return
  const cards = await io.cards()
  let merged = false
  for (const job of jobs) {
    if (!io.active()) return
    if (!job.issue || job.state === "merged") continue
    const card = cards.find((c) => (job.worker ? c.id === job.worker : c.issue === job.issue))
    if (!card) {
      if (job.worker) throw Error(`Missing worker ${job.worker}. Check Orchestrator.`)
      continue
    }
    job.worker = card.id
    job.session = card.session
    job.note = card.status
    job.state = "running"
    if (card.status === "failed") {
      if ((job.retries ?? 0) >= 3) {
        job.note = "Retry limit reached · needs attention"
        continue
      }
      if (!job.retryAt) job.retryAt = Date.now() + 60000 * 4 ** (job.retries ?? 0)
      if (Date.now() >= job.retryAt) {
        job.retries = (job.retries ?? 0) + 1
        delete job.retryAt
        await io.commit()
        if (io.active()) await io.retry(card.id)
        log(s, `Retry ${job.retries} · ${card.id}`)
      }
      continue
    }
    delete job.retryAt
    if (card.pr) job.pr = card.pr.number
    if (card.status === "merged") {
      if (io.delivered && (!job.pr || !(await io.delivered(job.pr)))) {
        job.note = "Awaiting merge to default branch"
        continue
      }
      job.state = "merged"
      log(s, `Merged #${job.issue}`)
      continue
    }
    if (!card.pr || !card.head || card.column === "done" || card.status === "draft") continue
    const policy = s.policy ?? defaults
    const wait = await io.beforeReview(card.id, card.head, policy.copilot === "required")
    if (!io.active()) return
    if (wait) {
      job.note = wait
      continue
    }
    if (card.reviewer || card.pr.ci !== "passing" || !["mergeable", "review_pending", "approved"].includes(card.status))
      continue
    if (card.reviewedHead === card.head) job.reviewedHead = card.head
    if (job.reviewedHead !== card.head) {
      await io.review(card.id, card.head)
      job.reviewedHead = card.head
      log(s, `Review PR #${card.pr.number}`)
      await io.commit()
      continue
    }
    job.note = "Awaiting human approval"
    if (merged || s.mode !== "auto" || card.approvedHead !== card.head || card.status !== "mergeable") continue
    const pr = await io.inspect(card.pr.number)
    if (!io.active() || !pr.clean || pr.head !== card.head || !safe(pr.files, pr.labels, policy) || !quality(pr.checks))
      continue
    await io.merge(card.id, card.head)
    merged = true
    job.note = "Merge requested"
    log(s, `Merge requested · PR #${card.pr.number}`)
    await io.commit()
  }
  const used = cards.filter((c) => c.column !== "done" && c.column !== "ready" && c.column !== "in_review").length
  for (const job of available(jobs, io.slots() - used)) {
    if (!io.active()) return
    if (!job.issue || !job.linked) continue
    job.worker = await io.launch(job.issue)
    job.state = "running"
    log(s, `Started ${job.worker} · #${job.issue}`)
    await io.commit()
  }
  if (!io.active() || jobs.some((j) => j.state !== "merged")) return
  const qa = await io.qa(jobs)
  run.checks = qa.checks
  if (!quality(qa.checks)) {
    log(s, "Waiting for green typecheck, unit, integration and E2E on the default branch")
    return
  }
  if (!run.summary || run.sha !== qa.sha) {
    run.summary = await io.retro(JSON.stringify({ parent, jobs, qa, events: s.log }).slice(0, 60000))
    if (!run.summary.trim()) throw Error("Empty retrospective")
    run.sha = qa.sha
    await io.commit()
  }
  if (!io.active()) return
  const final = await io.qa(jobs)
  if (!io.active() || final.sha !== qa.sha || !quality(final.checks)) return
  await io.report(
    parent.number,
    `Factory · ${jobs.length} merged tasks · CI passed on ${qa.sha}\n\n${run.summary.slice(0, 6000)}`,
  )
  if (!io.active()) return
  run.done = true
  s.finished.push(parent.number)
  log(s, `#${parent.number} ready for acceptance`)
}
