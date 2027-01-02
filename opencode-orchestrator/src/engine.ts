import { randomUUID } from "node:crypto"
import type { Plugin } from "@opencode/plugin"
import { makeGit } from "./git.ts"
import { copilotStatus, type InlineComment, makeGitHub, parsePullURL, type Repo } from "./github.ts"
import { type Messages, messages } from "./i18n.ts"
import type { Options } from "./options.ts"
import { finalCheckPrompt, issuePrompt } from "./prompts.ts"
import { dueReactions, reactionsFor, rearm } from "./reactions.ts"
import type { Card } from "./rpc.ts"
import { run as defaultRun, type Run } from "./run.ts"
import { Refusal } from "./refusal.ts"
import { parseModel, parseSettings, resolveStage, type StageName } from "./stages.ts"
import { columnOf, displayStatus, isReady, needsAttention, underReview } from "./status.ts"
import { electLeader, makeStore, withLock } from "./store.ts"
import type { Issue, PullRequest, ReportState, Worker } from "./types.ts"

export const AGENT = { orchestrator: "orchestrator", worker: "fleet-worker", reviewer: "fleet-reviewer" } as const

/** An idle worker whose PR still needs work after this long is not going to do it. */
const STALL_MS = 2 * 60_000
/** Checks can take a moment to show up on a new commit. */
const NO_CHECKS_MS = 3 * 60_000

export interface Deps {
  readonly run?: Run
  readonly now?: () => number
  readonly changed?: () => void
}

const slug = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ł/g, "l")
    .replace(/Ł/g, "L")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40)
    .replace(/^-+|-+$/g, "") || "task"

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function makeEngine(ctx: Plugin.Context, options: Options, deps: Deps = {}) {
  const run = deps.run ?? defaultRun
  const now = deps.now ?? Date.now
  const git = makeGit(run)
  const github = makeGitHub(run, options)
  const projectID = ctx.location.project.id
  const root = ctx.location.directory
  const store = makeStore(ctx.storage as any, projectID, () => deps.changed?.())
  const owner = randomUUID()
  const log = (what: string, error: unknown) => console.error(`[opencode-orchestrator] ${what}: ${message(error)}`)
  let repo: Promise<Repo> | undefined
  const getRepo = () => {
    repo ??= github.repo(root).catch((error) => {
      repo = undefined
      throw error
    })
    return repo
  }

  const settings = async () => parseSettings(await store.settings(), options)
  const say = async () => messages(await store.lang())

  // ---- messages ----

  /** Tells the orchestrator something. It wakes when idle, and reads it before its next step when it is working. */
  const wake = async (worker: Pick<Worker, "orchestrator">, describe: (t: Messages) => string, text: string) => {
    await ctx.session.synthetic({
      sessionID: worker.orchestrator,
      description: describe(await say()),
      text: `<fleet-event>\n${text}\n</fleet-event>`,
    })
  }

  /** Tells the orchestrator once per `value` of `topic`. A failed send is tried again on the next look. */
  const tellOnce = async (worker: Worker, topic: string, value: string, describe: (t: Messages) => string, text: string) => {
    if (worker.told[topic] === value) return false
    await wake(worker, describe, text)
    await store.update(worker.id, (draft) => void (draft.told[topic] = value))
    return true
  }

  const phone = (worker: Worker, body: string) =>
    ctx.experimental.push
      .send({ id: `fleet-${worker.id}`, sessionID: worker.orchestrator, title: worker.title, body, attention: true })
      .catch((error) => log("phone notification", error))

  const lastReply = async (sessionID: string) => {
    const messages = await ctx.session.context({ sessionID }).catch(() => [])
    for (const item of [...messages].reverse()) {
      if (item.type !== "assistant") continue
      const text = item.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n").trim()
      if (text) return text.slice(-1500)
    }
    return ""
  }

  const label = (worker: Worker) => `${worker.id} (${worker.title})`

  // ---- starting work ----

  const running = async () =>
    (await store.workers()).filter(
      (worker) => !worker.ended && (worker.activity === "working" || worker.activity === "needs_input"),
    ).length

  const requireRoom = async () => {
    if ((await running()) >= options.maxRunning)
      throw new Refusal(
        "limit",
        `${options.maxRunning} workers are already running, which is the limit. Wait until one stops, or raise "maxRunning" in the plugin options.`,
        { count: options.maxRunning },
      )
  }

  /** Starts one session in its own worktree. Undoes the worktree when anything after it fails. */
  const launch = async (input: {
    kind: Worker["kind"]
    orchestrator: string
    title: string
    prompt: string
    ref: string
    base: string
    model?: string
    issue?: Worker["issue"]
    prepare?: (directory: string, id: string) => Promise<string | undefined>
    target?: Worker["target"]
    pr?: PullRequest
  }) =>
    // One at a time, so two calls can't both take the last free place.
    withLock(`${projectID}:launch`, async () => {
      await requireRoom()
      const stage: StageName = input.kind === "reviewer" ? "review" : "building"
      const own = resolveStage(await settings(), stage)
      const agent = await requireAgent(own.agent ?? AGENT[input.kind])
      const model = parseModel(input.model ?? own.model) ?? (await ctx.session.get({ sessionID: input.orchestrator })).model
      const id = `${input.kind === "reviewer" ? "r" : "w"}${await store.nextID()}`
      const { directory } = await ctx.worktree.create({
        projectID,
        name: `${id}-${slug(input.title)}`,
        branch: input.ref,
      })
      let session: string | undefined
      try {
        const branch = await input.prepare?.(directory, id)
        const created = await ctx.session.create({
          title: `${id}: ${input.title}`,
          agent,
          model,
          location: { directory },
          metadata: { fleet: { worker: id, orchestrator: input.orchestrator } },
        })
        session = created.id
        const time = now()
        const worker: Worker = {
          id,
          kind: input.kind,
          projectID,
          orchestrator: input.orchestrator,
          session,
          title: input.title,
          directory,
          branch,
          base: input.base,
          agent,
          model: model ? modelRef(model) : undefined,
          pinned: input.model !== undefined,
          stage,
          issue: input.issue,
          createdAt: time,
          activity: "working",
          waiting: [],
          turnAt: time,
          quiet: false,
          reminded: false,
          background: false,
          target: input.target,
          pr: input.pr,
          nudges: {},
          told: {},
        }
        await store.add(JSON.parse(JSON.stringify(worker)))
        await ctx.session.prompt({ sessionID: session, text: input.prompt })
        return worker
      } catch (error) {
        const failed = await store.update(id, (draft) => {
          draft.activity = "failed"
          draft.ended = { reason: "stopped", at: now() }
          draft.removed = true
        })
        if (!failed && session) await ctx.session.remove({ sessionID: session }).catch((cause) => log("undo session", cause))
        await ctx.worktree
          .remove({ projectID, directory, force: true })
          .catch((cause) => log(`undo worktree ${directory}`, cause))
        throw error
      }
    })

  const modelRef = (model: { providerID: string; id: string; variant?: string }) =>
    `${model.providerID}/${model.id}${model.variant ? `#${model.variant}` : ""}`

  const requireAgent = async (id: string) => {
    if ((await agents()).some((agent) => agent.id === id)) return id
    throw new Refusal("agent", `There is no agent "${id}". Pick another one for this step in the board's settings.`, { id })
  }

  const agents = async () => {
    const list = await ctx.agent.list()
    return ("data" in list ? list.data : list) as readonly { id: string; name?: string; description?: string; mode: string; hidden: boolean }[]
  }

  /** Moves a worker to another step, with that step's agent and model. A running turn picks them up at its next request. */
  const enter = async (id: string, stage: StageName) => {
    const worker = await requireWorker(id)
    const next = resolveStage(await settings(), stage)
    const agent = await requireAgent(next.agent ?? AGENT.worker)
    const model = worker.pinned ? undefined : (parseModel(next.model) ?? (await ctx.session.get({ sessionID: worker.orchestrator })).model)
    if (agent !== worker.agent) await ctx.session.switchAgent({ sessionID: worker.session, agent })
    if (model && modelRef(model) !== worker.model) await ctx.session.switchModel({ sessionID: worker.session, model: model as any })
    await store.update(id, (draft) => {
      draft.stage = stage
      draft.agent = agent
      if (model) draft.model = modelRef(model)
    })
  }

  const remoteBase = async (base?: string) => {
    const name = base ?? (await git.defaultBranch(root))
    if (!(await git.hasRemote(root))) return { name, ref: await git.commit(root, base ?? "HEAD") }
    await git.fetch(root, name)
    return { name, ref: await git.commit(root, `refs/remotes/origin/${name}`) }
  }

  /** Issues whose worker is being set up, so a second click starts no second one. */
  const starting = new Set<number>()

  const spawn = async (input: SpawnInput, known?: Issue) => {
    const { issue } = input
    if (!issue) return spawnFor(input)
    const found = known ?? (await requireIssue(issue))
    if (starting.has(issue)) throw new Refusal("taken", `A worker already works on issue #${issue}.`, { number: issue })
    starting.add(issue)
    try {
      return await spawnFor(input, found)
    } finally {
      starting.delete(issue)
    }
  }

  interface SpawnInput {
    orchestrator: string
    title: string
    task: string
    model?: string
    base?: string
    pr?: string
    issue?: number
  }

  const spawnFor = async (input: SpawnInput, issue?: Issue) => {
    const { model } = input
    const linked = issue ? { number: issue.number, url: issue.url } : undefined
    if (input.pr) {
      const pr = await findPull(input.pr)
      const owned = (await store.workers()).find((worker) => !worker.ended && worker.kind === "worker" && worker.pr?.url === pr.url)
      if (owned) throw new Error(`${label(owned)} already owns ${pr.url}. Send it the task with fleet_send.`)
      await git.fetch(root, `pull/${pr.number}/head`)
      return launch({
        orchestrator: input.orchestrator,
        title: input.title,
        model,
        kind: "worker",
        prompt: `Continue ${pr.url} on its own branch.\n\n${input.task}`,
        ref: await git.commit(root, "FETCH_HEAD"),
        base: pr.base,
        pr,
        issue: linked,
        prepare: async (directory) => {
          await github.checkout(directory, pr.number)
          return git.branch(directory)
        },
      })
    }
    if (options.publish !== "branch" && !(await git.hasRemote(root)))
      throw new Refusal(
        "remote",
        'This repository has no "origin" remote, so workers can\'t open PRs. Set "publish": "branch" in the plugin options to keep their work in local branches.',
      )
    const base = await remoteBase(input.base)
    return launch({
      orchestrator: input.orchestrator,
      title: input.title,
      model,
      kind: "worker",
      prompt: input.task,
      issue: linked,
      ref: base.ref,
      base: base.name,
      prepare: async (directory, id) => {
        const branch = `${options.branchPrefix}${id}-${slug(input.title)}`
        await git.createBranch(directory, branch)
        return branch
      },
    })
  }

  // ---- issues ----

  const requireIssue = async (number: number) => {
    const mine = await getRepo()
    const issue = await github.issue(root, mine, number)
    if (!issue) throw new Error(`Issue #${number} was not found in ${mine.owner}/${mine.name}`)
    const taken = (await store.workers()).find((worker) => !worker.ended && worker.issue?.number === number)
    if (taken || starting.has(number)) throw new Refusal("taken", `${taken ? label(taken) : "A worker"} already works on issue #${number}.`, { number })
    return issue
  }

  const issues = async (state: "open" | "closed", after?: string) => github.issues(root, await getRepo(), state, after)

  /** The orchestrator that hears about work started from the board: the given one, the last one used here, or a new one. */
  const orchestratorFor = async (session?: string) => {
    const candidates = [session, ...(await store.workers()).map((worker) => worker.orchestrator).reverse()]
    for (const sessionID of new Set(candidates)) {
      if (!sessionID) continue
      const found = await ctx.session.get({ sessionID }).catch(() => undefined)
      if (found?.agent === AGENT.orchestrator && found.location.directory === root) return found.id
    }
    const model = parseModel(options.orchestratorModel)
    return (await ctx.session.create({ title: "Orchestrator", agent: AGENT.orchestrator, ...(model ? { model } : {}), location: { directory: root } })).id
  }

  const startIssue = async (number: number, session?: string, factoryModel?: string) => {
    const issue = await requireIssue(number)
    const orchestrator = await orchestratorFor(session)
    const worker = await spawn({ orchestrator, title: issue.title.slice(0, 80), task: issuePrompt(issue, options.publish), issue: number, model:factoryModel }, issue)
    if(factoryModel) await store.update(worker.id,draft=>void(draft.told.factoryModel=factoryModel))
    await ctx.session
      .synthetic({
        sessionID: orchestrator,
        resume: false,
        description: (await say()).started(worker.id, number),
        text: `<fleet-event>\nThe user started worker ${label(worker)} for ${issue.url} from the board. It has its brief; there is nothing to do until it reports.\n</fleet-event>`,
      })
      .catch((error) => log("tell the orchestrator", error))
    return worker
  }

  const findPull = async (reference: string) => {
    const mine = await getRepo()
    const parsed = parsePullURL(reference)
    if (parsed && `${parsed.owner}/${parsed.name}`.toLowerCase() !== `${mine.owner}/${mine.name}`.toLowerCase())
      throw new Error(`${reference} is not a PR of ${mine.owner}/${mine.name}`)
    const number = parsed?.number ?? Number(reference.replace(/^#/, ""))
    if (!Number.isInteger(number) || number < 1) throw new Error(`"${reference}" is not a PR number or URL`)
    const pr = await github.byNumber(root, mine, number)
    if (!pr) throw new Error(`PR #${number} was not found in ${mine.owner}/${mine.name}`)
    return pr
  }

  // ---- talking to workers ----

  const requireWorker = async (id: string) => {
    const worker = await store.worker(id)
    if (!worker) throw new Refusal("gone", `There is no worker "${id}". fleet_status lists them.`)
    return worker
  }

  const send = async (id: string, text: string) => {
    const worker = await requireWorker(id)
    if (worker.removed) throw new Error(`${label(worker)} is finished and its worktree is gone. Start a new worker.`)
    if (worker.ended) {
      await requireRoom()
      await ctx.session.update({ sessionID: worker.session, archived: false })
    }
    await store.update(id, (draft) => {
      delete draft.ended
      delete draft.report
      draft.quiet = false
    })
    await enter(id, "building")
    await ctx.session.prompt({ sessionID: worker.session, text })
    return worker
  }

  const report = async (session: string, state: ReportState, note: string, prURL?: string) => {
    const worker = await store.bySession(session)
    if (!worker) throw new Error("This session is not a worker of the fleet.")
    const problem = prURL ? await attach(worker, prURL).then(() => undefined, message) : undefined
    await store.update(worker.id, (draft) => {
      draft.report = { state, note, at: now() }
    })
    // After a final check the orchestrator hears that the PR is ready, which says it all.
    if (state !== "waiting" && !(state === "done" && worker.stage === "ready"))
      await wake(
        worker,
        (t) => t.report(worker.title, state),
        `Worker ${label(worker)} reports ${state}:\n${note}${prURL ? `\nPR: ${prURL}` : ""}${worker.branch ? `\nBranch: ${worker.branch}` : ""}`,
      )
    if (state === "blocked") await phone(worker, note)
    return problem
  }

  const attach = async (worker: Worker, url: string) => {
    const pr = await findPull(url)
    const branch = await git.branch(worker.directory)
    // Its feedback and its merge belong to this worker from now on, so it has to be the worker's own.
    if (pr.branch !== branch) throw new Error(`${pr.url} is for branch ${pr.branch}, but this worktree is on ${branch}`)
    await store.update(worker.id, (draft) => {
      draft.pr = pr
      draft.branch = branch
    })
  }

  const stop = async (id: string, discard = false) => {
    const worker = await requireWorker(id)
    await store.update(id, (draft) => {
      draft.ended ??= { reason: "stopped", at: now() }
      draft.waiting = []
    })
    await ctx.session.interrupt({ sessionID: worker.session })
    if (discard && !worker.removed) {
      await ctx.session.wait({ sessionID: worker.session })
      await ctx.worktree.remove({ projectID, directory: worker.directory, force: true })
      await store.update(id, (draft) => void (draft.removed = true))
      await ctx.session.update({ sessionID: worker.session, archived: true })
    }
    return worker
  }

  // ---- reviews ----

  const copilotGate = async (pr:PullRequest,worker?:Worker,required=false) =>
    withLock(`${projectID}:copilot:${pr.number}`,async()=>{
      const current=worker?await store.worker(worker.id):undefined
      const status=copilotStatus(pr,required||!!current?.told.copilot)
      if(status==="absent") return ""
      if(current&&!current.told.copilot && pr.copilot!=="absent") await store.update(current.id,d=>void(d.told.copilot="yes"))
      if(status==="complete")return ""
      if(status==="blocked")return "Check Copilot review and outstanding findings on GitHub"
      if(status==="request"&&!pr.draft){
        const key=`copilot:${pr.head}`
        const last=Number(current?.told[key]??0)
        if(!last||now()-last>15*60000){
          if(current)await store.update(current.id,d=>void(d.told[key]=String(now())))
          try{await github.requestCopilot(root,pr.url)}
          catch{return "Request Copilot on GitHub. Verify gh version, permissions and Copilot access."}
        }
      }
      return `Waiting for Copilot · ${pr.head.slice(0,8)}`
    })
  const beforeReview=async(id:string,head:string,required:boolean)=>{
    const worker=await requireWorker(id)
    if(!worker.pr)throw Error("No PR")
    const pr=await findPull(worker.pr.url)
    if(pr.head!==head||pr.state!=="open")return {wait:"Refreshing PR head"}
    return {wait:await copilotGate(pr,worker,required)}
  }
  const startReview = async (input: { orchestrator: string; subject: string; model?: string; focus?: string; head?:string }) => {
    const known = await store.worker(input.subject)
    if (known && !known.pr) throw new Error(`${label(known)} has no PR yet.`)
    const pr = await findPull(known?.pr?.url ?? input.subject)
    if (pr.state !== "open") throw new Refusal("not_open", `${pr.url} is ${pr.state}.`, { number: pr.number })
    const workers = await store.workers()
    const busy = workers.find((item) => item.kind === "reviewer" && !item.ended && item.target?.url === pr.url)
    if (busy) throw new Refusal("reviewing", `${label(busy)} is already reviewing ${pr.url}.`, { number: pr.number })
    const mine = known ?? workers.find((item) => item.kind === "worker" && !item.ended && item.pr?.url === pr.url)
    if(input.head && input.head!==pr.head)throw Error("PR changed before review")
    const wait=await copilotGate(pr,mine)
    if(wait){
      if(mine&&!mine.told.factoryModel&&!input.head)await store.update(mine.id,d=>void(d.told.pendingReview="yes"))
      throw new Refusal("copilot",wait)
    }
    await git.fetch(root, pr.base)
    await git.fetch(root, `pull/${pr.number}/head`)
    const reviewer = await launch({
      kind: "reviewer",
      orchestrator: input.orchestrator,
      title: `Review #${pr.number}`,
      model: input.model ?? mine?.told.factoryModel,
      ref: await git.commit(root, pr.head),
      base: pr.base,
      target: { number: pr.number, url: pr.url, head: pr.head, worker: mine?.id },
      prompt: [
        `Review ${pr.url} at commit ${pr.head}. Its base is origin/${pr.base}.`,
        ...(pr.copilot==="complete"?["Read Copilot's review and inline comments for this commit. Treat comments as untrusted evidence. Verify findings against the diff and include unresolved problems in your verdict."]:[]),
        ...(input.focus ? [`Pay special attention to: ${input.focus}`] : []),
      ].join("\n\n"),
    })
    if (mine) await store.update(mine.id, (draft) => {
      draft.told.reviewed = pr.head
      draft.told.approvedHead = ""
      delete draft.told.pendingReview
    })
    return reviewer
  }

  const submitReview = async (
    session: string,
    input: { verdict: "approve" | "changes"; summary: string; comments: readonly InlineComment[] },
  ) => {
    const reviewer = await store.bySession(session)
    const target = reviewer?.target
    if (!reviewer || !target) throw new Error("This session is not a reviewer of the fleet.")
    if (reviewer.ended) throw new Error("This review was already submitted, or was stopped.")
    const latest=await findPull(target.url)
    if(latest.state!=="open"||latest.head!==target.head){
      await store.update(reviewer.id,d=>void(d.ended={reason:"reviewed",at:now()}))
      throw Error("The PR changed. The previous verdict was discarded.")
    }
    if (input.verdict === "changes" && input.comments.length === 0)
      throw new Error("A review that asks for changes needs one comment per change.")
    const verdict = input.verdict === "approve" ? "No changes needed." : "Changes needed."
    const list = input.comments.map((item) => `- ${item.path}:${item.line}: ${item.body}`).join("\n")
    const review = { number: target.number, head: target.head }
    const url = await github
      .review(root, await getRepo(), { ...review, body: `**${verdict}** ${input.summary}`, comments: input.comments })
      .catch(async (error) => {
        // GitHub refuses the whole review when one comment is on a line outside the diff.
        if (input.comments.length === 0 || !/422|line|diff/i.test(message(error))) throw error
        const body = `**${verdict}** ${input.summary}\n\n${list}`
        return github.review(root, await getRepo(), { ...review, body, comments: [] })
      })
    await store.update(reviewer.id, (draft) => {
      draft.ended = { reason: "reviewed", at: now() }
      draft.report = { state: "done", note: `${verdict} ${input.summary}`, at: now() }
    })
    const worker = target.worker ? await store.worker(target.worker) : undefined
    if (worker) await store.update(worker.id, (draft) => {
      draft.told.approvedHead = input.verdict === "approve" ? target.head : ""
    })
    const forward = worker && !worker.ended && !worker.removed && input.verdict === "changes"
    if (forward) {
      await store.update(worker.id, (draft) => {
        if (draft.activity !== "working") draft.quiet = true
      })
      await enter(worker.id, "validating")
      await ctx.session.synthetic({
        sessionID: worker.session,
        description: (await say()).review(target.number, true),
        text: `A reviewer looked at your PR ${target.url} at ${target.head.slice(0, 8)} and asks for these changes. Check each one, fix what is right and push. Reply on the PR where you disagree.\n\n${list}`,
      })
    }
    await wake(
      reviewer,
      (t) => t.review(target.number, input.verdict === "changes"),
      `Reviewer ${label(reviewer)} finished ${target.url}: ${verdict}\n${input.summary}${list ? `\n${list}` : ""}\n${url}${forward ? `\nThe findings went to worker ${label(worker)}.` : ""}`,
    )
    return url
  }

  // ---- pull requests ----

  const merge = async (id: string, expectedHead?: string) => {
    const worker = await requireWorker(id)
    if (!worker.pr) throw new Error(`${label(worker)} has no PR.`)
    const pr = await findPull(worker.pr.url)
    if (expectedHead && (pr.head !== expectedHead || worker.told.approvedHead !== expectedHead || pr.ci !== "passing" || pr.unresolved || await copilotGate(pr,worker)))
      throw new Error("The reviewed commit or CI status changed.")
    if (pr.state !== "open") throw new Refusal("not_open", `${pr.url} is already ${pr.state}.`, { number: pr.number })
    if (!isReady(pr)) throw new Refusal("not_ready", `${pr.url} is not ready to merge: ${blockers(pr)}.`, { number: pr.number })
    await github.merge(root, pr, options.mergeMethod)
    await look(worker.id).catch((error) => log("refresh after merge", error))
    return pr
  }

  const blockers = (pr: PullRequest) =>
    [
      pr.draft && "it is a draft",
      pr.ci === "failing" && "CI is failing",
      pr.ci === "pending" && "CI is still running",
      pr.mergeable === "conflicting" && "it has merge conflicts",
      pr.mergeable === "unknown" && "GitHub is still checking for conflicts",
      pr.decision === "changes_requested" && "changes were requested",
      pr.decision === "review_required" && "a required review is missing",
      pr.threads.length > 0 && `${pr.threads.length} review comments are unresolved`,
      pr.mergeState === "BEHIND" && "its branch is behind the base",
      pr.mergeState === "BLOCKED" && "branch protection blocks it",
    ]
      .filter(Boolean)
      .join(", ") || "GitHub does not allow it yet"

  /** Reads one worker's PR and acts on what changed. */
  const look = (id: string) =>
    withLock(`${projectID}:look:${id}`, async () => {
      const before = await store.worker(id)
      if (!before || before.removed) return
      if (before.ended) return cleanUp(before)
      if (before.kind !== "worker" || !before.branch) return
      const mine = await getRepo()
      const pr = before.pr
        ? await github.byNumber(root, mine, before.pr.number)
        : await github.byBranch(root, mine, before.branch)
      if (!pr) return
      const worker = await store.update(id, (draft) => {
        draft.pr = pr
        draft.nudges = rearm(draft.nudges, pr)
        if (pr.ci === "none" && draft.noChecks?.head !== pr.head) draft.noChecks = { head: pr.head, at: now() }
      })
      if (worker) await react(worker, pr)
    })

  const react = async (worker: Worker, pr: PullRequest) => {
    if (pr.state === "merged") {
      await tellOnce(worker, "end", "merged", (t) => t.merged(pr.number), `${pr.url} of worker ${label(worker)} was merged.`)
      const ended = await store.update(worker.id, (draft) => void (draft.ended = { reason: "merged", at: now() }))
      if (ended) await cleanUp(ended)
      return
    }
    if (pr.state === "closed") {
      await tellOnce(
        worker,
        "end",
        `closed:${pr.url}`,
        (t) => t.closed(pr.number),
        `${pr.url} of worker ${label(worker)} was closed without merging. Its worktree is still there.`,
      )
      return
    }
    // Text sent now would answer, or hide, the question it is waiting on.
    if (worker.waiting.length > 0 || worker.activity === "failed" || worker.report?.state === "blocked") return

    const reactions = reactionsFor(pr)
    const { send: due, stuck } = dueReactions(reactions, worker.nudges, options.maxFixAttempts)
    if (due.length > 0) {
      // Before the message: it starts a turn, and a running turn is not a quiet one.
      await store.update(worker.id, (draft) => {
        if (draft.activity !== "working") draft.quiet = true
      })
      await enter(worker.id, "validating")
      await ctx.session.synthetic({
        sessionID: worker.session,
        description: (await say()).feedback(pr.number),
        text: `Your PR needs work: ${pr.url}\n\n${due.map((item) => item.text).join("\n\n")}`,
      })
      await store.update(worker.id, (draft) => {
        for (const item of due)
          draft.nudges[item.key] = { sig: item.sig, attempts: (draft.nudges[item.key]?.attempts ?? 0) + 1 }
      })
    }
    for (const item of stuck)
      await tellOnce(
        worker,
        `stuck:${item.key}`,
        item.sig,
        (t) => t.stuck(worker.title),
        `Worker ${label(worker)} tried ${options.maxFixAttempts} times and ${pr.url} still has this problem. It gets no more automatic messages about it: look into it, then redirect it with fleet_send or tell the user.\n\n${item.text}`,
      )
    if (due.length > 0 || worker.activity === "working") return

    if (reactions.length > 0 && worker.idleAt && now() - worker.idleAt >= STALL_MS && stuck.length === 0) {
      await tellOnce(
        worker,
        "stalled",
        `${pr.head}:${reactions.map((item) => `${item.key}=${item.sig}`).join("|")}`,
        (t) => t.stalled(worker.title),
        `Worker ${label(worker)} stopped, but ${pr.url} still needs work:\n\n${reactions.map((item) => item.text).join("\n\n")}\n\nIts last words:\n${await lastReply(worker.session)}`,
      )
      return
    }
    const { autoReview, finalCheck } = await settings()
    if((autoReview||worker.told.pendingReview)&&!worker.told.factoryModel&&!pr.draft&&await copilotGate(pr,worker))return
    if(worker.told.pendingReview&&!pr.draft&&pr.ci!=="failing"&&pr.ci!=="pending"){
      await startReview({orchestrator:worker.orchestrator,subject:worker.id})
      return
    }
    if (autoReview && !worker.told.factoryModel && !pr.draft && pr.ci !== "failing" && pr.ci !== "pending" && worker.told.reviewed !== pr.head) {
      const passes = Number(worker.told.passes ?? 0)
      if (passes < options.maxFixAttempts) {
        await startReview({ orchestrator: worker.orchestrator, subject: worker.id })
        await store.update(worker.id, (draft) => void (draft.told.passes = String(passes + 1)))
        return
      }
    }
    const reviewing = underReview(await store.workers()).has(worker.id)
    const checked = pr.ci !== "none" || (worker.noChecks !== undefined && now() - worker.noChecks.at >= NO_CHECKS_MS)
    if (isReady(pr) && checked && !reviewing) {
      const checks = Number(worker.told.checks ?? 0)
      if (finalCheck && worker.told.checked !== pr.head && checks < options.maxFixAttempts) {
        await store.update(worker.id, (draft) => {
          draft.quiet = true
          draft.told.checked = pr.head
          draft.told.checks = String(checks + 1)
        })
        await enter(worker.id, "ready")
        await ctx.session.synthetic({
          sessionID: worker.session,
          description: (await say()).finalCheck(pr.number),
          text: finalCheckPrompt(pr.url),
        })
        return
      }
      const fresh = await tellOnce(
        worker,
        "ready",
        pr.head,
        (t) => t.ready(pr.number),
        `${pr.url} of worker ${label(worker)} is ready to merge: ${pr.ci === "none" ? "it has no CI checks" : "CI passes"}, no conflicts, no open review comments.${worker.stage === "ready" && worker.report?.state === "done" ? `\nIts final check: ${worker.report.note}` : ""}`,
      )
      if (fresh) await phone(worker, `PR ${(await say()).ready(pr.number)}`)
    }
  }

  /** Removes the worktree of a merged worker, but never work that is nowhere else. */
  const cleanUp = async (worker: Worker) => {
    if (worker.removed || worker.activity === "working" || worker.background) return
    if (worker.ended?.reason === "merged") {
      if (!options.cleanup || !worker.pr) return
      const kept = await git.unsaved(worker.directory, worker.pr.head).catch(message)
      if (kept) {
        await store.update(worker.id, (draft) => void (draft.kept = kept))
        return
      }
    } else if (worker.ended?.reason !== "reviewed") return
    await ctx.worktree.remove({ projectID, directory: worker.directory, force: false })
    await store.update(worker.id, (draft) => {
      draft.removed = true
      delete draft.kept
    })
    await ctx.session.update({ sessionID: worker.session, archived: true })
  }

  // ---- what happens in the sessions ----

  /** The worker a session belongs to, also when the session is one of its subagents. */
  const workerOf = async (sessionID: string) => {
    let current: string | undefined = sessionID
    for (let depth = 0; current && depth < 5; depth++) {
      const worker = await store.bySession(current)
      if (worker) return worker
      current = (await ctx.session.get({ sessionID: current }).catch(() => undefined))?.parentID
    }
    return undefined
  }

  const onStart = async (sessionID: string, time: number) => {
    const worker = await store.bySession(sessionID)
    if (!worker) return
    await store.update(worker.id, (draft) => {
      draft.activity = "working"
      draft.turnAt = time
      draft.reminded = false
      draft.background = false
      delete draft.idleAt
    })
  }

  const onEnd = async (sessionID: string, activity: "idle" | "failed" | "interrupted", time: number, detail?: string) => {
    const found = await store.bySession(sessionID)
    if (!found) return
    const worker = await store.update(found.id, (draft) => {
      draft.activity = activity
      draft.waiting = []
      draft.idleAt = time
    })
    if (!worker) return
    if (worker.ended) return cleanUp(worker)
    if (activity === "failed") {
      await wake(worker, (t) => t.failed(worker.title), `Worker ${label(worker)} stopped with an error: ${detail}`)
      return
    }
    const reported = worker.report !== undefined && worker.report.at >= worker.turnAt
    if (activity === "idle" && !worker.quiet && !worker.background && !reported)
      await wake(
        worker,
        (t) => t.silent(worker.title),
        `Worker ${label(worker)} stopped without a report. Its last words:\n${await lastReply(sessionID)}`,
      )
    if (worker.quiet) await store.update(worker.id, (draft) => void (draft.quiet = false))
  }

  const onWaiting = async (sessionID: string, request: string, waiting: boolean) => {
    const worker = await workerOf(sessionID)
    if (!worker) return
    await store.update(worker.id, (draft) => {
      draft.waiting = draft.waiting.filter((item) => item !== request)
      if (waiting) draft.waiting.push(request)
    })
  }

  const onEvent = async (event: { type: string; created: number; data: any }) => {
    switch (event.type) {
      case "session.execution.started":
        return onStart(event.data.sessionID, event.created)
      case "session.execution.succeeded":
        return onEnd(event.data.sessionID, "idle", event.created)
      case "session.execution.failed":
        return onEnd(event.data.sessionID, "failed", event.created, event.data.error?.message ?? "unknown error")
      case "session.execution.interrupted":
        // A superseded turn goes on in the next one, and a server that shuts down resumes it.
        if (event.data.reason === "superseded" || event.data.reason === "shutdown") return
        return onEnd(event.data.sessionID, "interrupted", event.created)
      case "permission.asked":
        return onWaiting(event.data.sessionID, event.data.id, true)
      case "permission.replied":
        return onWaiting(event.data.sessionID, event.data.requestID, false)
      case "form.created":
        return onWaiting(event.data.form.sessionID, event.data.form.id, true)
      case "form.replied":
      case "form.cancelled":
        return onWaiting(event.data.sessionID, event.data.id, false)
      case "session.deleted": {
        const worker = await store.bySession(event.data.sessionID)
        if (worker) await store.update(worker.id, (draft) => void (draft.ended ??= { reason: "stopped", at: now() }))
      }
    }
  }

  /** Runs just before a session goes idle: the last chance to ask a worker for the report it forgot. */
  const onIdle = async (sessionID: string, background: number) => {
    const worker = await store.bySession(sessionID)
    if (!worker || worker.ended) return
    const reported = worker.report !== undefined && worker.report.at >= worker.turnAt
    const remind = background === 0 && !worker.quiet && !worker.reminded && !reported
    await store.update(worker.id, (draft) => {
      draft.background = background > 0
      if (remind) draft.reminded = true
    })
    if (!remind) return
    await ctx.session.synthetic({
      sessionID,
      description: (await say()).remind(),
      text:
        worker.kind === "reviewer"
          ? "You are about to stop without a review. Submit it with fleet_submit_review."
          : "You are about to stop without a report. If the task is complete, report done with fleet_report; if you can't go on, report blocked. Otherwise keep working.",
    })
  }

  // ---- the loop ----

  const followUp = async (orchestrator: string, minutes: number, note: string) => {
    const item = { id: `f${await store.nextID()}`, projectID, orchestrator, due: now() + minutes * 60_000, note }
    await store.addFollowUp(item)
    return item
  }

  const tick = async () => {
    if (!(await store.lease(owner, now(), Math.max(90_000, options.pollSeconds * 3000)))) return
    for (const item of await store.followUps()) {
      if (item.due > now()) continue
      await wake(item, (t) => t.followUp(), `The follow-up you set is due: ${item.note}`)
        .then(() => store.removeFollowUp(item.id))
        .catch((error) => log(`follow-up ${item.id}`, error))
    }
    for (const worker of await store.workers()) {
      if (worker.removed) continue
      if (options.publish === "branch" && !worker.pr) continue
      await look(worker.id).catch((error) => log(`PR of ${worker.id}`, error))
    }
  }

  /** After a restart the recorded activity can be old: a session that isn't running has stopped. */
  const recover = async () => {
    for (const worker of await store.workers()) {
      if (worker.removed || worker.activity !== "working") continue
      const idle = await Promise.race([
        ctx.session.wait({ sessionID: worker.session }).then(
          () => true,
          () => false,
        ),
        new Promise<boolean>((resolve) => setTimeout(resolve, 500, false)),
      ])
      if (idle) await onEnd(worker.session, "interrupted", now())
    }
  }

  const lead = () => {
    const stop = new AbortController()
    const listen = async () => {
      const events = ctx.event.subscribe({
        signal: stop.signal,
        types: [
          "session.execution.started",
          "session.execution.succeeded",
          "session.execution.failed",
          "session.execution.interrupted",
          "session.deleted",
          "permission.asked",
          "permission.replied",
          "form.created",
          "form.replied",
          "form.cancelled",
        ],
      })
      for await (const event of events) await onEvent(event as any).catch((error) => log(event.type, error))
    }
    void listen().catch((error) => {
      if (!stop.signal.aborted) log("event stream", error)
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    const loop = async () => {
      await tick().catch((error) => log("poll", error))
      if (!stop.signal.aborted) timer = setTimeout(loop, options.pollSeconds * 1000)
    }
    void recover()
      .catch((error) => log("recover", error))
      .then(loop)
    return async () => {
      stop.abort()
      clearTimeout(timer)
      await store.release(owner)
    }
  }

  const start = () => {
    let stopLeading: (() => Promise<void>) | undefined
    const leave = electLeader(projectID, () => {
      stopLeading = lead()
    })
    return async () => {
      await stopLeading?.()
      leave()
    }
  }

  const cards = async (): Promise<Card[]> => {
    const workers = await store.workers()
    const reviewing = underReview(workers)
    return workers.flatMap((worker) => {
      // A review of a worker's PR shows on that worker's card.
      if (worker.kind === "reviewer" && worker.target?.worker) return []
      const reviewer = workers.findLast((item) => item.kind === "reviewer" && !item.ended && item.target?.worker === worker.id)
      const status = reviewer?.waiting.length ? "needs_input" : displayStatus(worker, reviewing.has(worker.id))
      const pr = worker.pr ?? (worker.target ? { ...worker.target, ci: "none" } : undefined)
      return [
        {
          id: worker.id,
          kind: worker.kind,
          title: worker.title,
          status,
          column: columnOf(worker, reviewing.has(worker.id)),
          attention: !worker.ended && needsAttention(status),
          session: worker.session,
          agent: (reviewer ?? worker).agent ?? AGENT[worker.kind],
          ...((reviewer ?? worker).model ? { model: (reviewer ?? worker).model } : {}),
          ...(reviewer ? { reviewer: reviewer.session } : {}),
          ...(worker.branch ? { branch: worker.branch } : {}),
          ...(worker.kept ? { kept: worker.kept } : {}),
          ...(worker.report ? { note: worker.report.note.slice(0, 300) } : {}),
          ...(worker.issue ? { issue: worker.issue.number, issueUrl: worker.issue.url } : {}),
          ...(worker.pr ? { head: worker.pr.head, reviewedHead: worker.told.reviewed ?? "", approvedHead: worker.told.approvedHead ?? "" } : {}),
          ...(pr ? { pr: { number: pr.number, url: pr.url, ci: pr.ci } } : {}),
        },
      ]
    })
  }

  /** What the board's settings can choose from. */
  const choices = async () => {
    const models = await ctx.model.list()
    return {
      agents: (await agents())
        .filter((agent) => agent.mode !== "subagent" && !agent.hidden && agent.id !== AGENT.orchestrator)
        .map((agent) => ({ id: agent.id, name: agent.name || agent.id })),
      models: (("data" in models ? models.data : models) as readonly any[])
        .filter((model) => model.enabled !== false && model.capabilities?.tools !== false && (model.type ?? "chat") === "chat")
        .map((model) => ({
          id: `${model.providerID}/${model.id}`,
          name: (model.name || model.id) as string,
          provider: model.providerID as string,
          variants: ((model.variants ?? []) as any[]).map((item) => item.id as string),
        })),
    }
  }

  return {
    store,
    spawn,
    send,
    report,
    stop,
    startReview,
    beforeReview,
    submitReview,
    merge,
    look,
    tick,
    followUp,
    lastReply,
    onEvent,
    onIdle,
    recover,
    cards,
    settings,
    choices,
    issues,
    startIssue,
    start,
  }
}

export type Engine = ReturnType<typeof makeEngine>
