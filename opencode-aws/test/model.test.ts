import { expect, test } from "bun:test"
const { isActive, isEnding, isStale, summary, units } = require("../gui/model.js")

const MINUTE = 60_000
const now = 1_000_000_000_000
const active = (minutes: number, more = {}) => ({ state: "active", until: now + minutes * MINUTE, ...more })

test("splits the time left into two units at most", () => {
  expect([432, 43, 60, 0.5, -3, 1440 * 2 + 185, 1440 * 9].map((minutes) => units(minutes * MINUTE))).toEqual([[["h", 7], ["m", 12]], [["m", 43]], [["h", 1]], [], [], [["d", 2], ["h", 3]], [["d", 9]]])
})

test("a session ends by itself between two looks at the files", () => {
  expect([active(5), active(0), active(-1), { state: "active" }, { state: "unknown" }, { state: "unknown", checked: true }, { state: "none" }].map((item) => isActive(item, now))).toEqual([true, false, false, true, false, true, false])
  expect([active(5), active(5, { renews: true }), active(20), active(-1)].map((item) => isEnding(item, now))).toEqual([true, false, false, false])
  expect([active(5, { copied: now - 1 }), active(5, { copied: now + 1 }), active(5), active(-1, { copied: now - 1 })].map((item) => isStale(item, now))).toEqual([true, false, false, false])
  expect(summary([active(5), active(90), { state: "none", login: { state: "running" } }], now)).toEqual({ active: 2, ending: true, busy: true })
  expect(summary([{ state: "none", login: { state: "failed" } }], now)).toEqual({ active: 0, ending: false, busy: false })
})
