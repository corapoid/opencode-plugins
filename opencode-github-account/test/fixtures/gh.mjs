#!/usr/bin/env node
// Stands in for GitHub CLI: two accounts, and the active one in hosts.yml, as the real one has it.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs"
const file = `${process.env.HOME}/.config/gh/hosts.yml`
const args = process.argv.slice(2)
appendFileSync(`${file}.log`, `${args.join(" ")}\n`)
const active = readFileSync(file, "utf8").match(/user: (\S+)/)[1]
const users = { "octo-work": { name: "Octo at Work", avatar_url: "https://avatars.githubusercontent.com/u/583231?v=4" }, octocat: { name: "The Octocat", avatar_url: "https://avatars.githubusercontent.com/u/9919?v=4" } }
const command = args.join(" ")
if (command === "auth status --json hosts")
  console.log(JSON.stringify({ hosts: { "github.com": [...Object.keys(users), "expired"].map((login) => ({ state: login === "expired" ? "error" : "success", active: login === active, host: "github.com", login, tokenSource: "keyring", gitProtocol: "https" })) } }))
else if (args[1] === "switch") writeFileSync(file, `github.com:\n    user: ${args[args.indexOf("--user") + 1]}\n`)
else if (args[0] === "api") {
  const user = users[args[3] === "user" ? active : args[3].slice(6)]
  if (!user) { console.error("HTTP 404"); process.exit(1) }
  console.log(JSON.stringify(user))
} else { console.error(`fake gh: ${command}`); process.exit(1) }
