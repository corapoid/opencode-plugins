import { afterAll, beforeAll, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { appendFileSync, existsSync, writeFileSync } from "node:fs"
import { makeWorld } from "./world.ts"

const ADDRESS = "https://git.example.com/acme/lib"
let world: Awaited<ReturnType<typeof makeWorld>>

beforeAll(async () => {
  world = await makeWorld({
    permissions: [{ action: "*", resource: "*", effect: "allow" }, { action: "external_directory", resource: "*", effect: "ask" }, { action: "project_add_repository", resource: "*", effect: "ask" }],
    prepare(base) {
      writeFileSync(`${base}/api/AGENTS.md`, "Test with bun.\n")
      // An address on the net that git reads from this machine.
      appendFileSync(`${base}/.gitconfig`, `[url "file://${base}/api"]\n insteadOf = ${ADDRESS}\n`)
    },
    steps: {
      ADDREPO: [{ calls: [{ name: "project_add_repository", args: { source: "../api", description: "API sklepu" } }] }, { text: "Dodane." }],
      ADDSECRET: [{ calls: [{ name: "project_add_repository", args: { source: "https://t0ken@git.example.com/a/b" } }] }, { text: "Nie." }],
      ADDURL: [{ calls: [{ name: "project_add_repository", args: { source: ADDRESS } }] }, { text: "Dodane." }],
      DELEGATE: [{ calls: [{ name: "subagent", args: { agent: "general", description: "Zadanie", prompt: "podzadanie" } }] }, { text: "Zlecone." }],
      REMOVEREPO: [{ calls: [{ name: "project_remove_repository", args: { name: "lib" } }] }, { text: "Zdjęte." }],
    },
  })
}, 90_000)
afterAll(() => world?.stop())

const rpc = async (method: string, input: object = {}, folder = "shop") => {
  // A folder just opened is still loading its plugins.
  const { ok, json } = await world.until(method, async () => {
    const answer = await world.request("POST", `/api/rpc/opencode-projects/${method}?location%5Bdirectory%5D=${encodeURIComponent(world.at(folder))}`, { input })
    return answer.json?.type !== "rpc.unavailable" && answer
  })
  return ok ? json.output : { failed: JSON.stringify(json) }
}
/** What the model was told in the session's newest request. */
const told = (text: string) => world.model.turns.findLast((turn) => turn.user.includes(text) && turn.tools.length)!
/** Prompts, and answers a request for permission. */
async function ask(folder: string, text: string, reply?: "once" | "reject") {
  const { json } = await world.request("POST", "/api/session", { title: text, location: { directory: world.at(folder) } })
  const id = (json.data ?? json).id
  await world.request("POST", `/api/session/${id}/prompt`, { text })
  let asked: any
  if (reply) {
    asked = await world.until("permission", async () => (await world.request("GET", `/api/session/${id}/permission`)).json.data?.[0])
    const answered = await world.request("POST", `/api/session/${id}/permission/${asked.id}/reply`, { decision: reply })
    if (!answered.ok) throw new Error(JSON.stringify(answered.json))
  }
  await world.until(text, async () => (await world.request("GET", `/api/session/${id}`)).json.data.outcome)
  return asked
}

test("a project of one repository adds nothing to a session", async () => {
  await ask("shop", "czysta")
  expect(told("czysta").system).not.toContain("<project>")
  expect(told("czysta").tools).toContain("project_add_repository")
})

test("the agent adds a repository with the user's consent, and every new session knows it", async () => {
  await ask("shop", "ADDREPO nie", "reject")
  expect((await rpc("get")).repositories).toEqual([])
  const asked = await ask("shop", "ADDREPO tak", "once")
  expect([asked.action, asked.resources]).toEqual(["external_directory", [`${world.at("api")}/*`]])
  expect((await rpc("get")).repositories).toMatchObject([{ name: "api", folder: world.at("api"), description: "API sklepu", state: "ready" }])
  // Its next step in the same session.
  expect(told("ADDREPO tak").system).toContain("has 2 repositories")
  await ask("shop", "nowa")
  expect(told("nowa").system).toContain(`- api: API sklepu\n  ${world.at("api")}\n  Its own rules are in ${world.at("api/AGENTS.md")}`)
  // The other project stays as it was.
  await ask("api", "inna")
  expect(told("inna").system).not.toContain("<project>")
})

test("instructions reach new sessions, those in subfolders and in worktrees too", async () => {
  expect((await rpc("instruct", { instructions: "Commity po polsku." })).instructions).toBe("Commity po polsku.")
  execFileSync("git", ["worktree", "add", "-q", world.at("shop-wt"), "-b", "wt"], { cwd: world.at("shop") })
  await Promise.all([ask("shop/src", "podfolder"), ask("shop-wt", "drzewo")])
  for (const text of ["podfolder", "drzewo"]) {
    expect(told(text).system).toContain("Commity po polsku.")
    expect(told(text).system).toContain("- api: API sklepu")
  }
})

test("a subagent knows them as well", async () => {
  await ask("shop", "DELEGATE")
  const turn = await world.until("subagent", async () => world.model.turns.find((item) => item.user.includes("podzadanie") && item.tools.length))
  expect(turn.system).toContain("- api: API sklepu")
})

test("an address is copied by the server and can be taken off again", async () => {
  await ask("shop", "ADDSECRET")
  expect((await rpc("get")).repositories.length).toBe(1)
  expect(await ask("shop", "ADDURL", "once")).toMatchObject({ action: "project_add_repository", resources: [ADDRESS] })
  const lib = await world.until("copy", async () => (await rpc("get")).repositories.find((item: any) => item.name === "lib" && item.state === "ready"))
  expect(existsSync(`${lib.folder}/README.md`)).toBe(true)
  await ask("shop", "z kopią")
  expect(told("z kopią").system).toContain(`A copy of ${ADDRESS} for reading only`)
  const { json } = await world.request("GET", `/api/reference?location%5Bdirectory%5D=${encodeURIComponent(world.at("shop"))}`)
  expect(json.data.map((item: any) => item.name).sort()).toEqual(["api", "lib"])
  await ask("shop", "REMOVEREPO")
  expect((await rpc("get")).repositories.map((item: any) => item.name)).toEqual(["api"])
}, 60_000)

test("the settings refuse what makes no sense, and say why", async () => {
  expect((await rpc("add", { source: world.at("api") })).failed).toContain('"known"')
  expect((await rpc("add", { source: world.at("none") })).failed).toContain('"missing"')
  expect((await rpc("add", { source: world.at("shop") })).failed).toContain('"own"')
})

test("changes at the same time are all kept, and a new remote loses nothing", async () => {
  await Promise.all([rpc("add", { source: world.at("notatki") }), rpc("describe", { name: "api", description: "Nowy opis" }), rpc("instruct", { instructions: "Razem." }, "shop/src")])
  const before = await rpc("get")
  expect([before.instructions, before.repositories.map((item: any) => [item.name, item.description])]).toEqual(["Razem.", [["api", "Nowy opis"], ["notatki", undefined]]])
  execFileSync("git", ["remote", "add", "origin", "https://git.example.com/acme/shop"], { cwd: world.at("shop") })
  // A folder not opened before reads the project's id anew.
  execFileSync("git", ["worktree", "add", "-q", world.at("shop-wt2"), "-b", "wt2"], { cwd: world.at("shop") })
  expect((await rpc("get", {}, "shop-wt2")).instructions).toBe("Razem.")
})

test("a plain folder can be a project of repositories", async () => {
  await rpc("add", { source: world.at("shop") }, "notatki")
  await ask("notatki", "zbiorczy")
  expect(told("zbiorczy").system).toContain(`- shop\n  ${world.at("shop")}`)
})
