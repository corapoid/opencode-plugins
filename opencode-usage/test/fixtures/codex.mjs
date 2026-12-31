#!/usr/bin/env node
// The app server of the Codex CLI, as far as its limits go. Who is signed in comes last, as from the real one. CODEX_FAKE=old answers like a version without them.
import { createInterface } from "node:readline"
const old = process.env.CODEX_FAKE === "old"
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method } = JSON.parse(line)
  if (id === undefined) continue
  const result = {
    initialize: {},
    "account/read": { account: { type: "chatgpt", email: "octo@example.com", planType: "plus" } },
    "account/rateLimits/read": {
      rateLimits: { limitId: "codex", planType: "plus", primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 2000000000 }, secondary: { usedPercent: 91, windowDurationMins: 10080, resetsAt: 2000500000 } },
      rateLimitsByLimitId: null,
    },
  }[method]
  const answer = JSON.stringify(old && id > 0 ? { id, error: { code: -32600, message: "Invalid request" } } : { id, result })
  setTimeout(() => console.log(answer), method === "account/read" ? 100 : 0)
}
