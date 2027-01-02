import { afterAll, beforeAll, expect, test } from "bun:test"
import { execFileSync, spawn, type ChildProcess } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { type Action, serveModel, type Turn } from "./fixtures/model.ts"

/** Runs the plugin in a real OpenCode server with a scripted model, a fake gh and its own home folder. */
const opencode = process.env.OPENCODE_BIN ?? Bun.which("opencode")
const base = realpathSync(mkdtempSync(path.join(tmpdir(), "fleet-e2e-")))
const repo = path.join(base, "app")
const stateFile = path.join(base, "gh.json")
const port = 40_000 + Math.floor(Math.random() * 20_000)
const password = crypto.randomUUID()
let server: ChildProcess
let output = ""

const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: path.join(base, "home/.gitconfig") }, stdio: ["ignore", "pipe", "pipe"] }).trim()
const gh = () => JSON.parse(readFileSync(stateFile, "utf8"))
const pushed = () => git("ls-remote", "origin", `refs/heads/fleet/${greeter}-add-greeting`).split("\t")[0]!
const editGh = (edit: (state: any) => void) => {
  const state = gh()
  edit(state)
  writeFileSync(stateFile, JSON.stringify(state))
}
const issue = (number: number, title: string, body: string, over: object = {}) => ({
  number, title, body, url: `https://github.com/acme/app/issues/${number}`, state: "OPEN", updatedAt: `2026-12-0${number}T10:00:00Z`, authorAssociation: "NONE",
  author: { login: "ann" }, labels: { nodes: [{ name: "bug" }] }, assignees: { nodes: [] }, comments: { totalCount: 2 }, ...over,
})
const setCI = (state: any, result: "SUCCESS" | "FAILURE") => {
  state.prs[0].commits.nodes[0].commit.statusCheckRollup = { state: result, contexts: { nodes: [{ __typename: "CheckRun", name: "unit", conclusion: result, detailsUrl: "https://ci/1" }] } }
}

/** Ids of the two workers. The spawns run at the same time, so either can be w1. */
let greeter = ""
let asker = ""

const script = (turn: Turn): Action => {
  const step = turn.results.length
  if (turn.tools.includes("fleet_spawn")) {
    if (turn.user.includes("BUILD IT") && step === 0)
      return { calls: [{ name: "fleet_spawn", args: { title: "Add greeting", task: "TASK-A add hello.txt" } }, { name: "fleet_spawn", args: { title: "Ask something", task: "TASK-B" } }] }
    if (turn.user.includes("REVIEW IT") && step === 0) return { calls: [{ name: "fleet_review", args: { subject: greeter } }] }
    if (turn.user.includes("MERGE IT") && step === 0) return { calls: [{ name: "fleet_merge", args: { worker: greeter } }] }
    if (turn.user.includes("EDIT IT") && step === 0) return { calls: [{ name: "shell", args: { command: "git commit --allow-empty -m no", description: "x" } }] }
    return { text: "ok" }
  }
  if (turn.tools.includes("fleet_submit_review")) {
    if (step === 0) return { calls: [{ name: "shell", args: { command: `touch ${path.join(base, "by-reviewer")}`, description: "x" } }] }
    if (step === 1) return { calls: [{ name: "fleet_submit_review", args: { verdict: "changes", summary: "Looked at hello.txt", comments: [{ path: "hello.txt", line: 1, body: "Say goodbye too" }] } }] }
    return { text: "reviewed" }
  }
  if (turn.tools.includes("fleet_report")) {
    const commit = (text: string) => ({ calls: [{ name: "shell", args: { command: `echo ${text} >> hello.txt && git add . && git commit -qm ${text} && git push -q -u origin HEAD${text === "hello" ? " && gh pr create" : ""}`, description: "work" } }] })
    if (turn.user.includes("TASK-A")) {
      if (step === 0) return commit("hello")
      if (step === 1) return { calls: [{ name: "fleet_report", args: { state: "done", note: "Added hello.txt", pr: "https://github.com/acme/app/pull/1" } }] }
      return { text: "finished A" }
    }
    if (turn.user.includes("TASK-B")) return { text: "I forgot to report" }
    if (turn.user.includes("about to stop without a report")) return step === 0 ? { calls: [{ name: "fleet_report", args: { state: "blocked", note: "Which colour?" } }] } : { text: "waiting" }
    if (turn.user.includes("TASK-C")) return step === 0 ? { calls: [{ name: "fleet_report", args: { state: "done", note: "Fixed the typo" } }] } : { text: "finished C" }
    if (turn.user.includes("Final check of")) return step === 0 ? { calls: [{ name: "fleet_report", args: { state: "done", note: "Diff matches the task" } }] } : { text: "checked" }
    if (turn.user.includes("CI is failing")) return step === 0 ? commit("fix") : { text: "fixed CI" }
    if (turn.user.includes("A reviewer looked")) return step === 0 ? commit("goodbye") : { text: "handled review" }
    if (turn.user.includes("Blue")) return step === 0 ? { calls: [{ name: "fleet_report", args: { state: "done", note: "Blue it is" } }] } : { text: "ok" }
  }
  return { text: "Title" }
}
const model = serveModel(script)

const api = async (method: string, route: string, body?: unknown) => {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Basic ${btoa(`opencode:${password}`)}`, "x-opencode-directory": encodeURIComponent(repo) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${text.slice(0, 500)}`)
  return text ? JSON.parse(text) : undefined
}
const until = async <T>(what: string, check: () => Promise<T | undefined | false> | T | undefined | false, ms = 20_000): Promise<T> => {
  const end = Date.now() + ms
  let last: unknown
  while (Date.now() < end) {
    try {
      const value = await check()
      if (value) return value
    } catch (error) {
      last = error
    }
    await Bun.sleep(100)
  }
  throw new Error(`Timed out: ${what}. ${last ?? ""}\n${output.slice(-3000)}`)
}
const rpc = async (method: string, input: object = {}) => {
  const result = await api("POST", `/api/rpc/opencode-orchestrator/${method}?location[directory]=${encodeURIComponent(repo)}`, { input })
  return result.data ?? result.output ?? result
}
const cards = async (): Promise<any[]> => (await rpc("list", { lang: "pl" })).workers
/** Models that answered a turn with this in its newest message. */
const modelsFor = (text: string) => [...new Set(model.turns.filter((turn) => !turn.tools.includes("fleet_spawn") && turn.tools.length && turn.user.includes(text)).map((turn) => turn.model))]
const card = async (id: string) => (await cards()).find((item) => item.id === id)
const heard = (text: string) => model.turns.some((turn) => turn.tools.includes("fleet_spawn") && turn.user.includes(text))

const startServer = async () => {
  const home = path.join(base, "home")
  const { XDG_CONFIG_HOME, XDG_DATA_HOME, XDG_STATE_HOME, XDG_CACHE_HOME, ...env } = process.env
  server = spawn(opencode!, ["serve", "--port", String(port), "--hostname", "127.0.0.1", "--print-logs"], {
    cwd: repo,
    env: { ...env, HOME: home, PATH: `${path.join(base, "bin")}:${process.env.PATH}`, FAKE_GH_STATE: stateFile, OPENCODE_SERVER_PASSWORD: password, OPENCODE_PASSWORD: password, OPENCODE_DISABLE_AUTOUPDATE: "1" },
  })
  server.stdout!.on("data", (data) => (output += data))
  server.stderr!.on("data", (data) => (output += data))
  await until("server", async () => (await cards()) !== undefined, 40_000)
}
const stopServer = async () => {
  if (!server || server.exitCode !== null) return
  const gone = new Promise((done) => server.once("exit", done))
  // `opencode` may be a script that starts the server and doesn't take it along.
  Bun.spawnSync(["pkill", "-P", String(server.pid)])
  server.kill()
  await gone
}

beforeAll(async () => {
  const home = path.join(base, "home")
  const config = path.join(home, ".config/opencode")
  const bin = path.join(base, "bin")
  for (const folder of [config, bin, repo]) mkdirSync(folder, { recursive: true })
  symlinkSync(path.join(import.meta.dir, "fixtures/gh.mjs"), path.join(bin, "gh"))
  writeFileSync(stateFile, JSON.stringify({ prs: [], reviews: [], issues: [
    issue(5, "Typo in the README", "TASK-C the title says appp"), issue(4, "Dark mode", "x", { assignees: { nodes: [{ login: "bob" }] } }), issue(3, "Old idea", "x"), issue(2, "Done", "x", { state: "CLOSED" }),
  ] }))
  writeFileSync(path.join(home, ".gitconfig"), "[user]\n name = T\n email = t@example.com\n[init]\n defaultBranch = main\n")
  git("init", "-q", "-b", "main")
  writeFileSync(path.join(repo, "README.md"), "app\n")
  git("add", ".")
  git("commit", "-qm", "first")
  execFileSync("git", ["init", "-q", "--bare", path.join(base, "origin.git")])
  git("remote", "add", "origin", path.join(base, "origin.git"))
  git("push", "-q", "-u", "origin", "main")
  writeFileSync(path.join(config, "opencode.json"), JSON.stringify({
    model: "fake/fake",
    providers: { fake: { name: "Fake", package: "@opencode/ai/providers/openai-compatible", settings: { baseURL: model.url, apiKey: "none" }, models: Object.fromEntries(["fake", "fixer", "critic", "closer"].map((id) => [id, { name: id, limit: { context: 200000, output: 8000 } }])) } },
    agents: { mender: { description: "Mends", mode: "primary", system: "YOU ARE THE MENDER" }, critic: { description: "Reads", mode: "primary", system: "YOU ARE THE CRITIC" } },
    plugins: [{ package: path.resolve(import.meta.dir, ".."), options: { pollSeconds: 1 } }],
  }))
  await startServer()
}, 60_000)

afterAll(async () => {
  await stopServer()
  model.stop()
  if (process.env.KEEP) console.log(base)
  else rmSync(base, { recursive: true, force: true })
})

test("task to merged PR", async () => {
  const session = (await api("POST", "/api/session", { agent: "orchestrator", location: { directory: repo } })).data
  const say = (text: string) => api("POST", `/api/session/${session.id}/prompt`, { text })

  // Each step gets its own agent and model.
  const choices = await rpc("settings")
  expect(choices.models.map((item: any) => item.id)).toContain("fake/critic")
  expect(choices.agents.map((item: any) => item.id)).toEqual(expect.arrayContaining(["build", "mender", "critic"]))
  expect(choices.agents.map((item: any) => item.id)).not.toContain("orchestrator")
  const stages = { building: {}, validating: { agent: "mender", model: "fake/fixer" }, review: { agent: "critic", model: "fake/critic" }, ready: { model: "fake/closer" } }
  await rpc("saveSettings", { settings: { stages, autoReview: false, finalCheck: false } })

  await say("BUILD IT")
  await until("worker A reports", () => heard("reports done:\nAdded hello.txt"))
  await until("forgetful worker is reminded and reports", () => heard("reports blocked:\nWhich colour?"))
  const byTitle = async (title: string) => (await cards()).find((item) => item.title === title).id
  greeter = await byTitle("Add greeting")
  asker = await byTitle("Ask something")
  expect((await card(greeter)).branch).toBe(`fleet/${greeter}-add-greeting`)
  await until("blocked shows", async () => (await card(asker)).attention)
  expect((await card(asker)).column).toBe("building")
  expect(git("status", "--porcelain")).toBe("")

  // Red CI goes to the worker, without the orchestrator.
  await until("PR is linked", async () => (await card(greeter)).pr?.number === 1)
  const head = pushed()
  editGh((state) => setCI(state, "FAILURE"))
  await until("worker pushes a fix", () => pushed() !== head)
  editGh((state) => setCI(state, "SUCCESS"))
  await until("orchestrator hears it is ready", () => heard("is ready to merge"))
  expect(heard("CI is failing")).toBe(false)
  expect(modelsFor("TASK-A")).toEqual(["fake"])
  expect(modelsFor("CI is failing")).toEqual(["fixer"])
  const mended = model.turns.find((turn) => turn.model === "fixer")!
  expect(mended.system).toContain("YOU ARE THE MENDER")
  expect(mended.system).toContain("fleet_report")
  expect(mended.tools).not.toContain("fleet_spawn")
  expect(await card(greeter)).toMatchObject({ column: "ready", agent: "mender", model: "fake/fixer" })

  // For a look in the app: HOLD names a file, and the server stays up until it is removed.
  if (process.env.HOLD) {
    writeFileSync(process.env.HOLD, JSON.stringify({ port, password, base, session: session.id }))
    while (await Bun.file(process.env.HOLD).exists()) await Bun.sleep(300)
    return
  }

  // Review findings go to the worker and are posted.
  const reviewed = pushed()
  const bot = { login: "copilot-pull-request-reviewer", __typename: "Bot" }
  const copilot = (oid: string) => ({ author: bot, state: "COMMENTED", commit: { oid } })
  editGh((s) => { s.prs[0].reviews = { nodes: [copilot(head)] } })
  const gate = () => rpc("beforeReview", { id: greeter, head: reviewed, required: false })
  expect((await gate()).wait).toContain("Waiting for Copilot")
  await say("REVIEW IT")
  await until("review queued behind Copilot", () => model.turns.some(t => t.results.some(r=>r.includes("Copilot"))))
  expect(gh().requests).toBe(1)
  editGh((s) => { s.prs[0].reviews.nodes.push(copilot(reviewed)) })
  expect((await gate()).wait).toBe("")
  await until("review reaches the orchestrator", () => heard("Changes needed."))
  expect(gh().reviews[0]).toMatchObject({ event: "COMMENT", commit_id: reviewed, comments: [{ path: "hello.txt", line: 1 }] })
  expect(model.turns.find((turn) => turn.model === "critic")!.system).toContain("YOU ARE THE CRITIC")
  expect(model.turns.filter((turn) => turn.tools.includes("fleet_submit_review")).every((turn) => turn.model === "critic")).toBe(true)
  // The reviewer's limits hold for an agent of the user's own.
  expect(model.turns.some((turn) => turn.model === "critic" && turn.results[0]?.includes("A fleet reviewer may not do this"))).toBe(true)
  expect(existsSync(path.join(base, "by-reviewer"))).toBe(false)
  await until("worker handles the review", () => pushed() !== reviewed)
  expect((await rpc("beforeReview", { id: greeter, head: pushed(), required: false })).wait).toContain("Waiting for Copilot")
  expect(gh().requests).toBe(2)
  await until("reviewer's worktree is gone", () => git("worktree", "list").split("\n").length === 3)

  // A task from GitHub: listed by page, started from the board, and only once.
  const first = await rpc("issues", { state: "open" })
  expect(first).toMatchObject({ total: 3, issues: [{ number: 5, labels: ["bug"], comments: 2 }, { number: 4, assignees: ["bob"] }] })
  expect((await rpc("issues", { state: "open", after: first.next })).issues.map((item: any) => item.number)).toEqual([3])
  expect((await rpc("issues", { state: "closed" })).issues.map((item: any) => item.number)).toEqual([2])
  const { id: typo } = await rpc("startIssue", { number: 5, session: session.id })
  await until("the issue's worker reports", () => heard("reports done:\nFixed the typo"))
  expect(await card(typo)).toMatchObject({ issue: 5, title: "Typo in the README" })
  await expect(rpc("startIssue", { number: 5 })).rejects.toThrow("already works on")
  await rpc("stop", { id: typo })

  // The orchestrator can't commit.
  const before = git("rev-parse", "HEAD")
  await say("EDIT IT")
  await until("commit is refused", () => model.turns.some((turn) => turn.user.includes("EDIT IT") && turn.results.length > 0))
  expect(git("rev-parse", "HEAD")).toBe(before)

  // A restarted server picks the fleet up where it was.
  await until("ready again", async () => (await card(greeter)).status === "mergeable")
  await stopServer()
  await startServer()
  expect((await card(asker)).status).toBe("blocked")
  editGh((state) => setCI(state, "FAILURE"))
  const red = pushed()
  await until("worker fixes CI after the restart", () => pushed() !== red)
  // With the final check on, its own agent and model look once more before the PR is called ready.
  await rpc("saveSettings", { settings: { stages, autoReview: false, finalCheck: true } })
  editGh((state) => setCI(state, "SUCCESS"))
  await until("final check reaches the orchestrator", () => heard("Its final check: Diff matches the task"))
  expect(modelsFor("Final check of")).toEqual(["closer"])

  // Merging waits for the user.
  await until("ready again", async () => (await card(greeter)).status === "mergeable")
  await say("MERGE IT")
  const request: any = await until("merge asks", async () => (await api("GET", `/api/session/${session.id}/permission`)).data?.[0])
  expect(request.action).toBe("fleet_merge")
  expect(gh().prs[0].state).toBe("OPEN")
  await api("POST", `/api/session/${session.id}/permission/${request.id}/reply`, { decision: "once" })
  await until("merged and cleaned up", async () => (await card(greeter)).status === "merged" && !git("worktree", "list").includes(`${greeter}-`))
  expect(await card(greeter)).toMatchObject({ column: "done" })
}, process.env.HOLD ? 1_800_000 : 120_000)
