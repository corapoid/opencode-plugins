import { expect, test } from "bun:test"
const { placeIn, widthOf } = require("../gui/foot.js")

const account = { id: "account", order: 10, width: 60, grows: true }
const updates = { id: "updates", order: 20, width: 45, grows: false }
const aws = { id: "aws", order: 30, width: 51, grows: false }

test("icons of several plugins share a line, whichever of them there are", () => {
  // However they started.
  const all = [aws, account, updates]
  expect(placeIn(all, "account")).toEqual({ isFirst: true, isEnd: true, before: 0, after: 104 })
  expect(placeIn(all, "updates")).toEqual({ isFirst: false, isEnd: true, before: 0, after: 55 })
  expect(placeIn(all, "aws")).toEqual({ isFirst: false, isEnd: true, before: 0, after: 0 })
  // Without the account they start the line.
  expect(placeIn([aws, updates], "updates")).toEqual({ isFirst: true, isEnd: false, before: 0, after: 0 })
  expect(placeIn([aws, updates], "aws")).toEqual({ isFirst: false, isEnd: false, before: 49, after: 0 })
  expect(placeIn([aws], "aws")).toEqual({ isFirst: true, isEnd: false, before: 0, after: 0 })
  expect(placeIn([], "aws")).toEqual({ isFirst: true, isEnd: false, before: 0, after: 0 })
})

test("an icon has room for its number", () => {
  expect([widthOf({ size: 16, count: 0 }), widthOf({ size: 16, count: 4 }), widthOf({ size: 22, count: 12 })]).toEqual([32, 45, 59])
})
