import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { defaults } from "../src/plan.ts"

test("Settings edits the policy before enabling Auto in the same project", async () => {
  const module = { exports: null as any }
  const ui = new Proxy(
    {},
    {
      get:
        (_, kind) =>
        (props: any, children: any[] = []) => ({ kind, props, children }),
    },
  )
  let panel: any,
    pending = Promise.resolve()
  const state = { mode: "manual", policy: defaults, log: [] }
  const signal = { Connect() {}, Fire() {}, Version: () => 1 }
  const service = {
    OnEvent: () => signal,
    ConfirmAsync: async () => true,
    RpcAsync: async (_: string, method: string, input: any, location: any) => {
      assert.equal(location.directory, "/example")
      if (method === "library")
        return {
          ok: true,
          json: {
            output: {
              cards: [".agents", ".claude"].map((src) => ({
                path: src + "/skills/retro/SKILL.md",
                category: "Review & testing",
                name: "retro",
                description: "Inspect a session",
              })),
            },
          },
        }
      if (method === "read")
        return { ok: true, json: { output: { path: input.path, body: "Test", header: "", version: "1" } } }
      if (method === "configure") state.policy = input
      if (input.action === "auto") state.mode = "auto"
      return { ok: true, json: { output: method === "catalog" ? { agents: [] } : state } }
    },
  }
  runInNewContext(readFileSync(new URL("../gui/init.js", import.meta.url), "utf8"), {
    module,
    require: (id: string) => (id.endsWith("/plugin") ? { defineWindow: (fn: any) => fn } : ui),
    task: {
      spawn: (fn: any) => {
        pending = fn()
      },
    },
  })
  module.exports({
    GetService: () => service,
    CreateSignal: () => signal,
    AddPanel: (p: any) => (panel = p),
    AddSlot() {},
    AddCommand() {},
    CreateEditor: () => {
      let text = ""
      return { Text: () => text, SetText: (s: string) => (text = s), Changed: signal }
    },
  })
  const props = { directory: "/example", width: 500 }
  panel.onFocus(props)
  await pending
  const nodes = () => {
    const root = panel.render({ Memo: (_: string, _v: string, fn: any) => fn(), Handler: (fn: any) => fn }, props)
    const walk = (n: any): any[] => (n ? [n, ...(Array.isArray(n.children) ? n.children.flatMap(walk) : [])] : [])
    return walk(root)
  }
  const click = async (text: string) => {
    const button = nodes().find((n) => n.kind === "button" && n.props.text === text)
    assert.ok(button, text)
    button.props.onPress()
    await pending
  }
  await click("Settings")
  nodes()
    .find((n) => n.kind === "field")
    .props.editor.SetText("src/ui/, test/")
  nodes()
    .find((n) => n.kind === "segmented")
    .props.onChange({ value: "required" })
  await click("Auto")
  assert.equal(state.mode, "manual")
  await click("Save settings")
  assert.equal(state.policy.paths.join(","), "src/ui/,test/")
  assert.equal(state.policy.copilot, "required")
  await click("Auto")
  assert.equal(state.mode, "auto")
  await click("Done")
  assert.ok(nodes().some((n) => n.kind === "tabs"))
  nodes()
    .find((n) => n.kind === "tabs")
    .props.onChange({ value: "Skills" })
  await pending
  const tiles = () => nodes().filter((n) => n.props?.label?.startsWith("/retro"))
  assert.equal(tiles().length, 1)
  nodes()
    .find((n) => n.props?.label === "Review & testing")
    .props.onPress()
  assert.equal(tiles().length, 0)
  nodes()
    .find((n) => n.kind === "field")
    .props.editor.SetText("inspect")
  tiles()[0].props.onPress()
  await pending
  const source = () => nodes().find((n) => n.props?.label === "Edit source").props
  assert.equal(source().items.length, 2)
  source().onChange({ value: ".claude/skills/retro/SKILL.md" })
  await pending
  assert.equal(source().value, ".claude/skills/retro/SKILL.md")
})
