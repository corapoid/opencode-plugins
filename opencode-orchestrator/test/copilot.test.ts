import { test, expect } from "bun:test"
import { parsePull, copilotStatus } from "../src/github.ts"
const bot = { login: "copilot-pull-request-reviewer", __typename: "Bot" }
const review = { author: bot, state: "COMMENTED", commit: { oid: "now" } }
const pr = (reviews: unknown[], pending = false) =>
  parsePull(
    {
      headRefOid: "now",
      reviews: { nodes: reviews },
      reviewRequests: { nodes: pending ? [{ requestedReviewer: bot }] : [] },
    },
    [],
  )
test("Copilot must finish on the current commit", () => {
  expect(copilotStatus(pr([]))).toBe("absent")
  expect(copilotStatus(pr([], true))).toBe("waiting")
  expect(copilotStatus(pr([review], true))).toBe("waiting")
  expect(copilotStatus(pr([review]))).toBe("complete")
  expect(copilotStatus(pr([{ ...review, commit: { oid: "old" } }]))).toBe("request")
  expect(copilotStatus(pr([{ ...review, state: "DISMISSED" }]))).toBe("request")
  expect(copilotStatus(pr([{ ...review, author: { login: "copilot", __typename: "User" } }]))).toBe("absent")
  expect(copilotStatus(pr([]), true)).toBe("request")
})
