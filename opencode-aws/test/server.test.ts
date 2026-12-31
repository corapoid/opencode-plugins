import { afterAll, expect, test } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { makeHome } from "./world.ts"

const home = makeHome()
let stop = async () => {}
afterAll(async () => {
  await stop()
  home.remove()
})

test("works in a real server", async () => {
  for (const folder of [".config/opencode", "work"]) mkdirSync(home.at(folder), { recursive: true })
  writeFileSync(home.at(".config/opencode/opencode.json"), JSON.stringify({ plugins: [{ package: path.resolve(import.meta.dir, ".."), options: { folders: home.folders } }] }))
  const port = 40_000 + Math.floor(Math.random() * 20_000)
  const password = crypto.randomUUID()
  const { XDG_CONFIG_HOME, XDG_DATA_HOME, XDG_STATE_HOME, XDG_CACHE_HOME, AWS_CONFIG_FILE, AWS_SHARED_CREDENTIALS_FILE, SAML2AWS_CONFIGFILE, ...env } = process.env
  const server = Bun.spawn([process.env.OPENCODE_BIN ?? "opencode", "serve", "--port", String(port), "--hostname", "127.0.0.1"], {
    cwd: home.at("work"), stdout: "ignore", stderr: "ignore",
    env: { ...env, HOME: home.base, OPENCODE_SERVER_PASSWORD: password, OPENCODE_PASSWORD: password, OPENCODE_DISABLE_AUTOUPDATE: "1" },
  })
  stop = async () => {
    // `opencode` may be a script that starts the server and doesn't take it along.
    Bun.spawnSync(["pkill", "-P", String(server.pid)])
    server.kill()
    await server.exited
  }
  const rpc = async (method: string, input: object = {}): Promise<any> => {
    const response = await fetch(`http://127.0.0.1:${port}/api/rpc/opencode-aws/${method}`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Basic ${btoa(`opencode:${password}`)}` }, body: JSON.stringify({ input }),
    })
    if (!response.ok) throw new Error(await response.text())
    return Object.fromEntries(((await response.json()) as any).output.accounts.map((item: any) => [item.id, item]))
  }
  const until = async (check: () => Promise<any>) => {
    let last: unknown
    for (const end = Date.now() + 30_000; Date.now() < end; await Bun.sleep(100)) {
      const value = await check().catch((error) => void (last = error))
      if (value) return value
    }
    throw new Error(`Timed out: ${last}`)
  }
  expect(await until(() => rpc("list"))).toMatchObject({ "media-int": { state: "active" }, "platform-prod": { state: "expired" }, default: { lacks: "aws-azure-login" } })
  expect((await rpc("login", { id: "platform-prod" }))["platform-prod"].login.state).toMatch(/waiting|running/)
  await until(async () => (await rpc("list"))["platform-prod"].login.number === "42")
  writeFileSync(home.at("approve-platform-prod"), "")
  expect((await until(async () => ((all) => !all["platform-prod"].login && all)(await rpc("list"))))["platform-prod"].state).toBe("active")
  expect((await rpc("check"))["revoked"].checked).toBe(false)
  expect((await rpc("cancel", { id: "none such" })).revoked).toBeDefined()
  expect((await rpc("copy", { id: "media-int" }))["media-int"].copied).toBeGreaterThan(Date.now())
}, 60_000)
