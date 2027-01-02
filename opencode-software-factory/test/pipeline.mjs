import { serveModel } from "../../opencode-orchestrator/test/fixtures/model.ts"
import { execFileSync, spawn } from "node:child_process"
import { mkdtemp, mkdir, writeFile, rm, realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import assert from "node:assert/strict"

const home = await realpath(await mkdtemp(join(tmpdir(), "factory-e2e-")))
const project = join(home, "app")
const password = crypto.randomUUID()
const port = 40000 + Math.floor(Math.random() * 19000)
const model = serveModel(() => ({
  text: JSON.stringify([
    { title: "One", body: "Build account", paths: ["account"], after: [] },
    { title: "Two", body: "Check account", paths: ["spec"], after: [1] },
  ]),
}))
let server
try {
  await mkdir(project)
  await mkdir(join(home, ".config/opencode"), { recursive: true })
  const git = (...args) =>
    execFileSync("git", args, { cwd: project, env: { HOME: home, PATH: process.env.PATH }, encoding: "utf8" })
  git("init", "-q", "-b", "main")
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "first", "--allow-empty")
  git("clone", "-q", "--bare", ".", join(home, "remote.git"))
  git("remote", "add", "origin", join(home, "remote.git"))
  git("fetch", "-q", "origin")
  git("remote", "set-head", "origin", "main")
  await writeFile(
    join(home, ".config/opencode/opencode.json"),
    JSON.stringify({
      model: "fake/test",
      providers: {
        fake: {
          name: "Test",
          package: "@opencode/ai/providers/openai-compatible",
          settings: { baseURL: model.url, apiKey: "none" },
          models: { test: { name: "test", limit: { context: 200000, output: 8000 } } },
        },
      },
      plugins: [
        { package: resolve("."), options: { model: "fake/test" } },
        { package: resolve("../opencode-orchestrator") },
      ],
    }),
  )
  await writeFile(
    join(home, "gh"),
    `#!/bin/sh
case "$1 $2" in
  "repo view") echo '{"url":"https://github.com/test/example","viewerPermission":"ADMIN","owner":{"login":"test"},"name":"example","nameWithOwner":"test/example","defaultBranchRef":{"name":"main"}}';;
  "api user") echo tester;;
  "issue list") echo '[{"number":100,"title":"Parent","body":"Build app","author":{"login":"tester"},"labels":[{"name":"factory:autopilot"}],"state":"OPEN"}]';;
  "issue view") echo '{"number":1,"title":"One","author":{"login":"tester"},"state":"OPEN","labels":[{"name":"ready-for-agent"}]}';;
  "label create") exit 0;;
  "api repos/test/example/issues") if test -f "$HOME/first";then echo '{"number":2}';else touch "$HOME/first";echo '{"number":1}';fi;;
  "api repos/test/example/issues/100/sub_issues") echo '{}';;
  "api repos/test/example/issues/"*) echo '{"id":11}';;
  "api graphql") echo '{"data":{"repository":{"issue":{"number":1,"url":"https://github.com/test/example/issues/1","title":"One","body":"Build account","author":{"login":"tester"},"authorAssociation":"OWNER","updatedAt":"2026-01-01T00:00:00Z","state":"OPEN"}}}}';;
  *) exit 1;;
esac`,
    { mode: 0o700 },
  )
  server = spawn("opencode", ["serve", "--port", String(port), "--hostname", "127.0.0.1"], {
    cwd: project,
    env: {
      HOME: home,
      PATH: home + ":" + process.env.PATH,
      OPENCODE_SERVER_PASSWORD: password,
      OPENCODE_PASSWORD: password,
    },
  })
  const control = async (action) => {
    const response = await fetch(
      `http://127.0.0.1:${port}/api/rpc/opencode-software-factory/pilot?location[directory]=${encodeURIComponent(project)}`,
      {
        method: "POST",
        headers: { authorization: `Basic ${btoa(`opencode:${password}`)}`, "content-type": "application/json" },
        body: JSON.stringify({ input: { action } }),
      },
    )
    const json = await response.json()
    if (!response.ok) throw Error(JSON.stringify(json))
    return json.output ?? json.data ?? json
  }
  for (let i = 0; ; i++) {
    try {
      await control("status")
      break
    } catch (e) {
      if (i > 80) throw e
      await Bun.sleep(100)
    }
  }
  const enabled = await control("supervised")
  assert.equal(enabled.mode, "supervised", enabled.failure)
  let state
  for (let i = 0; i < 150; i++) {
    state = await control("status")
    if (!state.running) break
    await Bun.sleep(100)
  }
  assert.ok(state.run?.jobs[0]?.worker, JSON.stringify(state.log))
  assert.equal(state.run.jobs[1].state, "queued")
  assert.match(git("worktree", "list"), /fleet\//)
  await control("stop")
  console.log("Autopilot: issue → plan → sub-issues → worktree; dependent task stayed queued")
} finally {
  if (server) {
    server.kill()
    await new Promise((resolve) => (server.exitCode !== null ? resolve() : server.once("exit", resolve)))
  }
  model.stop()
  await rm(home, { recursive: true, force: true })
}
