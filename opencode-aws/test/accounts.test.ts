import { afterAll, expect, test } from "bun:test"
import { existsSync, readFileSync, statSync, symlinkSync, renameSync, lstatSync } from "node:fs"
import path from "node:path"
import { readAccounts, timeOf } from "../src/accounts.ts"
import { failureIn, makeAws } from "../src/aws.ts"
import { change, parse } from "../src/ini.ts"
import type { Account } from "../src/rpc.ts"
import { HOUR, makeHome, MINUTE } from "./world.ts"

const homes: ReturnType<typeof makeHome>[] = []
const world = () => {
  const home = makeHome()
  homes.push(home)
  const place = { home: home.base, folders: home.folders, env: { AWS_PROFILE: "other", AWS_ACCESS_KEY_ID: "other" } }
  const aws = makeAws(place)
  const get = (id: string) => aws.list().accounts.find((item) => item.id === id)!
  const until = async (id: string, check: (item: Account) => unknown) => {
    for (const end = Date.now() + 8000; Date.now() < end; await Bun.sleep(25)) if (check(get(id))) return get(id)
    throw new Error(`Timed out: ${JSON.stringify(get(id))}`)
  }
  const ran = () => (existsSync(home.at("ran.log")) ? readFileSync(home.at("ran.log"), "utf8").trim().split("\n") : [])
  return { ...home, place, aws, get, until, ran, credentials: () => parse(readFileSync(home.at(".aws/credentials"), "utf8")) }
}
afterAll(() => homes.forEach((home) => home.remove()))

const read = (file: string) => readFileSync(path.join(import.meta.dir, "..", file), "utf8")

test("both languages have every message the interface asks for", () => {
  const [en, pl] = ["en", "pl"].map((lang) => JSON.parse(read(`gui/locales/${lang}.json`)))
  expect(Object.keys(pl)).toEqual(Object.keys(en))
  const holes = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort()
  for (const key of Object.keys(en)) expect([key, holes(pl[key])]).toEqual([key, holes(en[key])])
  const code = read("gui/init.js")
  for (const [, key] of code.matchAll(/\bt\("([\w.]+)"/g)) expect([key, key! in en]).toEqual([key, true])
  for (const [, name] of code.matchAll(/\bbutton\("(\w+)"/g)) for (const key of [`action.${name}`, `action.${name}.label`]) expect([key, key in en]).toEqual([key, true])
  const names = (type: string) => [...read("src/rpc.ts").split(`type ${type} =`)[1]!.split("\n")[0]!.matchAll(/"(\w+)"/g)].map((match) => match[1])
  for (const via of names("Via")) expect([via, `via.${via}` in en]).toEqual([via, true])
  for (const failure of names("Failure")) expect([failure, `failure.${failure}` in en]).toEqual([failure, true])
})

test("reads and changes the files of AWS CLI", () => {
  const text = "; c\n[a]\nx = 1\ns3 =\n  x = 9\nurl = https://a?b=c\n\n# end\n[ b ]\nX=2\n"
  expect([...parse(text)]).toEqual([["a", { x: "1", s3: "", url: "https://a?b=c" }], ["b", { x: "2" }]])
  expect(change(text, "a", { x: "5", y: "6" })).toBe("; c\n[a]\nx = 5\ns3 =\n  x = 9\nurl = https://a?b=c\n\n# end\ny = 6\n[ b ]\nX=2\n")
  expect(change("[a]\nx = 1", "a", { y: "$&" })).toBe("[a]\nx = 1\ny = $&")
  expect(change(text, "none", { x: "5" })).toBe(text)
  expect(timeOf("2026-12-22T19:58:50+01:00")).toBe(Date.UTC(2026, 11, 22, 18, 58, 50))
  expect(timeOf("2020-01-01T00:00:00UTC")).toBe(Date.UTC(2020, 0, 1))
  expect([timeOf("soon"), timeOf(undefined)]).toEqual([undefined, undefined])
})

test("tells how each account stands without running anything, and keeps the secrets", () => {
  const { aws, get, ran, at } = world()
  const now = Date.now()
  expect(get("media-int")).toMatchObject({ via: "sso", state: "active", renews: true, number: "100000000002", role: "Developer", can: true })
  expect(get("media-int").until! - now).toBeGreaterThan(51 * MINUTE)
  // SSO comes before saml2aws, as AWS CLI takes it first.
  expect(get("media-prod")).toMatchObject({ via: "sso", state: "none", number: "100000000003" })
  expect(get("media-reports")).toMatchObject({ via: "source", through: "media-int", state: "active", number: "100000000009", role: "Reports", can: true })
  expect(get("platform-int")).toMatchObject({ via: "saml", state: "active", number: "100000000004", can: true })
  expect(get("platform-int").until! - now).toBeGreaterThan(7 * HOUR)
  expect(get("platform-prod")).toMatchObject({ via: "saml", state: "expired", role: "Operator" })
  // In saml2aws only.
  expect(get("nopass")).toMatchObject({ via: "saml", state: "none", can: true })
  expect(get("revoked")).toMatchObject({ via: "keys", state: "unknown", can: false })
  expect(get("backup-bot")).toMatchObject({ via: "keys", state: "permanent", can: false })
  expect(get("default")).toMatchObject({ via: "azure", state: "none", can: false, lacks: "aws-azure-login", number: "100000000001" })
  expect(get("loop")).toMatchObject({ state: "none", can: false })
  expect(aws.list().accounts.map((item) => item.id).slice(0, 2)).toEqual(["media-int", "media-prod"])
  expect(get("platform-int").command).toEqual([at("aws-bin/saml2aws"), "login", "--idp-account", "platform-int", "--profile", "platform-int", "--force"])
  expect(JSON.stringify(aws.list())).not.toMatch(/SECRET|OLDID|OLDTOKEN|someone@/)
  expect(ran()).toEqual([])
})

test("nothing is configured", () => {
  expect(readAccounts({ home: "/nonexistent", env: {} })).toEqual([])
})

test("logs in to SSO in the browser, and refreshes only a copy of the keys that was there", async () => {
  const { aws, until, ran, put, credentials, at, token } = world()
  put("real-credentials", readFileSync(at(".aws/credentials"), "utf8"))
  renameSync(at("real-credentials"), at("elsewhere"))
  renameSync(at(".aws/credentials"), at("gone"))
  symlinkSync(at("elsewhere"), at(".aws/credentials"))
  token("media-int", -5)

  aws.login("media-prod")
  const page = await until("media-prod", (item) => item.login?.url)
  expect(page.login).toEqual({ state: "running", url: "https://oidc.eu-west-1.amazonaws.com/authorize?client_id=abc&state=media-prod" })
  // Two at once, and none twice.
  aws.login("media-prod")
  aws.login("media-reports")
  await until("media-int", (item) => item.login?.url)
  put("approve-media-prod", "")
  put("approve-media-int", "")
  expect(await until("media-prod", (item) => !item.login)).toMatchObject({ state: "active" })
  expect(await until("media-int", (item) => !item.login)).toMatchObject({ state: "active" })
  expect(ran().filter((line) => line.includes("sso login"))).toEqual(["aws sso login --sso-session media-prod", "aws sso login --sso-session media-int"])

  expect(credentials().get("media-int")).toMatchObject({ aws_access_key_id: "NEWID", aws_secret_access_key: "NEW/SECRET", aws_session_token: "NEWTOKEN" })
  expect(credentials().has("media-prod")).toBe(false)
  expect(credentials().get("backup-bot")!.aws_access_key_id).toBe("SECRETKEY1")
  expect(readFileSync(at("elsewhere"), "utf8")).toContain("# a note of the user's")
  expect(statSync(at("elsewhere")).mode & 0o777).toBe(0o600)
  expect(lstatSync(at(".aws/credentials")).isSymbolicLink()).toBe(true)
  expect((await until("media-int", (item) => item.copied)).copied! - Date.now()).toBeGreaterThan(7 * HOUR)
})

test("goes on with an SSO session that has only to be used, without the browser", async () => {
  const { aws, until, ran, put, token } = world()
  token("media-int", -5, { refreshToken: "r", registrationExpiresAt: new Date(Date.now() + HOUR).toISOString() })
  put("alive-media-int", "")
  aws.login("media-int")
  expect(await until("media-int", (item) => !item.login)).toMatchObject({ state: "active" })
  expect(ran().join("\n")).not.toContain("sso login")
})

test("logs in with saml2aws one after another, and shows the number for the phone", async () => {
  const { aws, get, until, ran, put } = world()
  aws.login("platform-prod")
  aws.login("platform-int")
  expect((await until("platform-prod", (item) => item.login?.number)).login).toEqual({ state: "running", approve: true, number: "42" })
  expect(get("platform-int").login).toEqual({ state: "waiting" })
  put("approve-platform-prod", "")
  expect(await until("platform-prod", (item) => !item.login)).toMatchObject({ state: "active" })
  await until("platform-int", (item) => item.login?.number)
  aws.cancel("platform-int")
  expect(get("platform-int").state).toBe("active")
  expect(get("platform-int").login).toBeUndefined()
  // A stopped one makes room for the next.
  aws.login("nopass")
  expect((await until("nopass", (item) => item.login?.state === "failed")).login).toMatchObject({ failure: "password" })
  aws.login("broken")
  const { login } = await until("broken", (item) => item.login?.state === "failed")
  expect(login).toMatchObject({ failure: "failed" })
  expect(login!.output).toContain("https://login.example.com/x no such host")
  aws.cancel("broken")
  expect(get("broken").login).toBeUndefined()
  // Neither the user's AWS_PROFILE nor their questions come along.
  expect(ran()[0]).toBe("saml2aws login --idp-account platform-prod --profile platform-prod --force --skip-prompt")
  aws.login("backup-bot")
  expect(get("backup-bot").login).toBeUndefined()
})

test("asks AWS about sessions only when told to", async () => {
  const { aws, get, ran, put, credentials } = world()
  await aws.check()
  expect(get("revoked")).toMatchObject({ state: "unknown", checked: false })
  expect(get("backup-bot")).toMatchObject({ checked: true })
  expect(get("media-int")).toMatchObject({ state: "active", checked: true })
  expect(ran().every((line) => line.includes("sts get-caller-identity"))).toBe(true)
  expect(ran().join()).not.toContain("platform-prod")
  // With new keys nothing is known again.
  put(".aws/credentials", "[revoked]\naws_access_key_id = Z\naws_session_token = Z\n")
  expect(get("revoked").checked).toBeUndefined()
  expect(credentials().size).toBe(1)
})

test("knows why a login failed", () => {
  const of = (tail: string, more = {}) => failureIn({ code: 1, stdout: "", tail, late: false, ...more })
  expect([of("x", { late: true }), of("Enter verification code EOF"), of("Please check that your username and password is correct."), of("no such host"), of("spawn ENOENT", { code: null })]).toEqual(["timeout", "code", "password", "failed", "missing"])
})
