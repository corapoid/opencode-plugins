#!/usr/bin/env node
// Stands in for the GitHub CLI. FAKE_GH_STATE is a JSON file: { prs: [node...], reviews: [], issues: [node...] }.
import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
const file = process.env.FAKE_GH_STATE
const state = JSON.parse(readFileSync(file, "utf8"))
const save = () => writeFileSync(file, JSON.stringify(state, null, 2))
const args = process.argv.slice(2)
const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim()
const field = (name) => args.find((item) => item.startsWith(`${name}=`))?.slice(name.length + 1)
const print = (value) => console.log(typeof value === "string" ? value : JSON.stringify(value))
const command = args.slice(0, 2).join(" ")
if (command === "repo view") print({ owner: { login: "acme" }, name: "app" })
else if (command === "api graphql" && /\bissues?\(/.test(field("query"))) {
  const issues = state.issues ?? []
  const number = field("number")
  const matching = issues.filter((issue) => issue.state === field("state"))
  // Two a page, so that paging is used.
  const from = Number(field("after") ?? 0)
  print({ data: { repository: number
    ? { issue: issues.find((issue) => issue.number === Number(number)) ?? null }
    : { issues: { totalCount: matching.length, pageInfo: { hasNextPage: from + 2 < matching.length, endCursor: String(from + 2) }, nodes: matching.slice(from, from + 2) } } } })
} else if (command === "api graphql") {
  // The head moves when the branch is pushed, as on GitHub. Not saved: the test edits the file at the same time.
  for (const pr of state.prs) {
    if (pr.state !== "OPEN") continue
    pr.headRefOid = git("ls-remote", "origin", `refs/heads/${pr.headRefName}`).split("\t")[0]
  }
  const number = field("number")
  print({ data: { repository: number
    ? { pullRequest: state.prs.find((pr) => pr.number === Number(number)) ?? null }
    : { pullRequests: { nodes: state.prs.filter((pr) => pr.headRefName === field("branch")) } } } })
} else if (command === "pr edit" && args.includes("--add-reviewer") && args.includes("@copilot")) {
  state.requests = (state.requests || 0) + 1
  save()
} else if (command === "pr create") {
  const branch = git("branch", "--show-current")
  const number = state.prs.length + 1
  const url = `https://github.com/acme/app/pull/${number}`
  state.prs.push({ number, url, title: branch, state: "OPEN", isDraft: false, headRefOid: git("rev-parse", "HEAD"), headRefName: branch,
    baseRefName: "main", mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", reviewDecision: null, author: { login: "me" },
    commits: { nodes: [{ commit: { statusCheckRollup: { state: "PENDING", contexts: { nodes: [] } } } }] },
    reviewThreads: { nodes: [] }, latestReviews: { nodes: [] } })
  save()
  git("push", "--quiet", "origin", `HEAD:refs/pull/${number}/head`)
  print(url)
} else if (command === "pr merge") {
  const pr = state.prs.find((item) => item.url === args[2])
  pr.headRefOid = git("ls-remote", "origin", `refs/heads/${pr.headRefName}`).split("\t")[0]
  if (args[args.indexOf("--match-head-commit") + 1] !== pr.headRefOid) { console.error("head changed"); process.exit(1) }
  pr.state = "MERGED"
  save()
} else if (args[0] === "api" && args[1].endsWith("/reviews")) {
  state.reviews.push(JSON.parse(readFileSync(0, "utf8")))
  save()
  print({ html_url: "https://github.com/acme/app/pull/1#review" })
} else { console.error(`fake gh: ${args.join(" ")}`); process.exit(1) }
