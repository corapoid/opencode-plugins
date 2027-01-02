import { cp, mkdir, mkdtemp, rm, readFile } from "node:fs/promises"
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
    execFileSync(process.execPath, ["--experimental-strip-types", import.meta.filename, "--isolated"], {
      cwd: join(home, "project"),
      env: { HOME: home, PATH: process.env.PATH, FACTORY_TEST_HOME: home },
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
