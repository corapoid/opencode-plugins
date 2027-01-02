import { cp, mkdir, mkdtemp, rm, readFile, writeFile } from "node:fs/promises"
import { execFileSync } from "node:child_process"
import { tmpdir } from "node:os"
import { join } from "node:path"
import assert from "node:assert/strict"

if (!process.argv.includes("--isolated")) {
  const home = await mkdtemp(join(tmpdir(), "factory-smoke-"))
  try {
    const plugin = join(home, ".config/opencode/plugins/opencode-software-factory")
    await mkdir(plugin, { recursive: true })
    for (const p of ["package.json", "src", "gui"]) await cp(p, join(plugin, p), { recursive: true })
    await mkdir(join(home, "project"))
    execFileSync("git", ["init", "-q", join(home, "project")])
    for (const p of ["package.json", "src", "gui"])
      await cp(join("../opencode-orchestrator", p), join(plugin, "../opencode-orchestrator", p), { recursive: true })
    await writeFile(
      join(home, "gh"),
      `#!/bin/sh
case "$1 $2" in
  "repo view") echo '{"url":"https://github.com/test/example","viewerPermission":"ADMIN","nameWithOwner":"test/example","defaultBranchRef":{"name":"main"}}';;
  "api user") echo tester;;
  "issue list") echo '[]';;
  "label create") exit 0;;
  *) exit 1;;
esac`,
      { mode: 0o700 },
    )
    execFileSync(process.execPath, ["--experimental-strip-types", import.meta.filename, "--isolated"], {
      cwd: join(home, "project"),
      env: { HOME: home, PATH: home + ":" + process.env.PATH, FACTORY_TEST_HOME: home },
      stdio: "inherit",
    })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
} else {
  const { Service } = await import("@opencode/client/service")
  const { OpenCode } = await import("@opencode/client")
  const { Factory } = await import("../src/rpc.ts")
  assert.ok(process.env.FACTORY_TEST_HOME && process.env.FACTORY_TEST_HOME === process.env.HOME)
  const endpoint = await Service.ensure({ command: ["opencode", "serve", "--service", "--port", "0"] })
  try {
    const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })
    const rpc = client.rpc(Factory)
    const opts = { location: { directory: process.cwd() } }
    for (let i = 0; ; i++) {
      try {
        assert.equal((await rpc.catalog({}, opts)).agents.length, 8)
        break
      } catch (e) {
        if (e.type !== "rpc.unavailable" || i === 10) throw e
        await new Promise((resolve) => setTimeout(resolve, 300))
      }
    }
    assert.equal((await rpc.pilot({ action: "status" }, opts)).mode, "manual")
    const policy = { paths: ["src/ui/"], label: "factory:merge", maxFiles: 8, copilot: "required" }
    assert.ok((await rpc.configure({ ...policy, paths: ["../"] }, opts)).failure)
    await rpc.configure(policy, opts)
    assert.deepEqual((await rpc.pilot({ action: "status" }, opts)).policy, policy)
    const enabled = await rpc.pilot({ action: "supervised" }, opts)
    assert.equal(enabled.mode, "supervised", enabled.failure)
    for (let i = 0; i < 30; i++) {
      const state = await rpc.pilot({ action: "status" }, opts)
      if (!state.running) {
        assert.match(state.log[0], /Watching/)
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    assert.equal((await rpc.pilot({ action: "manual" }, opts)).mode, "manual")
    const path = ".opencode/agents/griller.md"
    const draft = await rpc.read({ path }, opts)
    await rpc.save({ path, version: draft.version, body: "Test prompt" }, opts)
    assert.ok((await readFile(path, "utf8")).endsWith("Test prompt"))
    assert.equal((await rpc.read({ path }, opts)).body, "Test prompt")
    console.log("Factory RPC passed")
  } finally {
    await Service.stop()
  }
}
