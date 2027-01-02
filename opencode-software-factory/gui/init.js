const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const factory = "opencode-software-factory"
const fleet = "opencode-orchestrator"

module.exports = plugin.defineWindow((ctx) => {
  const server = ctx.GetService("Server")
  const layout = ctx.GetService("Layout")
  const tabs = ctx.GetService("Tabs")
  const dialog = ctx.GetService("Dialog")
  const changed = ctx.CreateSignal()
  const update = () => changed.Fire()
  const body = ctx.CreateEditor()
  const goal = ctx.CreateEditor()
  const model = ctx.CreateEditor()
  const steps = ctx.CreateEditor()
  /** @param {string} key */
  const setting = (key) => doc.header.match(new RegExp(`^${key}:([^\\r\\n]*)`, "m"))?.[1].trim() || ""
  const dirty = () =>
    doc && (doc.body !== body.Text() || model.Text() !== setting("model") || steps.Text() !== setting("steps"))
  const title = ctx.CreateEditor()
  const details = ctx.CreateEditor()
  const filter = ctx.CreateEditor()
  filter.Changed.Connect(update)
  let directory = "",
    tab = "Flow",
    notice = "",
    busy = false,
    generation = 0
  /** @type {any} */
  let data = {}
  /** @type {any} */
  let doc = null
  /** @type {any} */
  let board = null
  /** @type {any} */
  let workers = null
  /** @param {string} method @param {any} input */
  async function rpc(method, input, id = factory) {
    const here = directory
    const send = () => server.RpcAsync(id, method, input, { directory: here })
    let answer = await send()
    for (
      let i = 0;
      i < 10 && here === directory && !answer.ok && JSON.stringify(answer.json || "").includes("rpc.unavailable");
      i++
    ) {
      await task.wait(0.3)
      if (here !== directory) throw Error("Project changed")
      answer = await send()
    }
    if (here !== directory) throw Error("Project changed")
    const json = answer.json || {}
    const result = json.output || json.data || json
    if (!answer.ok || result.failure)
      throw Error(result.failure || json.error?.message || answer.error || `${id}: ${method} failed`)
    return result
  }
  /** @param {()=>Promise<any>} action */
  function run(action) {
    if (busy) return
    const mine = generation
    busy = true
    notice = ""
    update()
    task.spawn(async () => {
      try {
        await action()
      } catch (e) {
        if (mine === generation) notice = String(e)
      } finally {
        if (mine === generation) {
          busy = false
          update()
        }
      }
    })
  }
  async function load() {
    if (tab === "Board") board = await rpc("board", {})
    else if (tab === "Runs") workers = (await rpc("list", {}, fleet)).workers
    else data = await rpc("catalog", {})
  }
  /** @param {string} dir */
  function show(dir) {
    if (dir === directory) return
    generation++
    directory = dir
    data = {}
    tab = "Flow"
    busy = false
    board = workers = doc = null
    for (const editor of [body, goal, title, details, filter]) editor.SetText("")
    if (dir) run(load)
    else update()
  }
  /** @param {()=>Promise<void>} next */
  async function leave(next) {
    const mine = generation
    if (dirty() && !(await dialog.ConfirmAsync({ title: "Discard changes?", body: doc.path, confirmLabel: "Discard" })))
      return
    if (mine !== generation) return
    doc = null
    await next()
  }
  /** @param {string} path */
  function edit(path) {
    run(() =>
      leave(async () => {
        doc = await rpc("read", { path })
        body.SetText(doc.body)
        model.SetText(setting("model"))
        steps.SetText(setting("steps"))
      }),
    )
  }
  /** @param {string} method @param {any} input @param {string} label */
  function execute(method, input, label, id = fleet) {
    const mine = generation
    run(async () => {
      if (
        !(await dialog.ConfirmAsync({
          title: label,
          body: directory + "\n" + (input.title || input.text || input.id || ""),
          confirmLabel: label,
        })) ||
        mine !== generation
      )
        return
      const result = await rpc(method, input, id)
      if (result.session) {
        tabs.Open({ sessionId: result.session })
        return
      }
      if (method === "ticket") {
        title.SetText("")
        details.SetText("")
      } else tab = "Runs"
      notice = result.url || `${label} · ${result.id}`
      await load()
    })
  }
  /** @param {any} view */
  function content(view) {
    /** @param {string} text @param {()=>void} action */
    const button = (text, action) =>
      ui.button({ text, variant: "neutral", size: "small", disabled: busy, onPress: view.Handler(action) })
    /** @param {string} s */
    const heading = (s) => ui.text(s, { weight: "medium", size: 15, color: "text-strong" })
    /** @param {any} editor @param {string} label */
    const field = (editor, label) => ui.field({ editor, label, placeholder: label, w: "full", readOnly: busy })
    const rows = []
    if (doc) {
      const path = doc.path
      rows.push(heading(path), ui.text(doc.header))
      if (path.includes("/agents/")) {
        rows.push(ui.text("Model"), field(model, "Inherit model"))
        if (path.startsWith(".opencode")) rows.push(ui.text("Step limit"), field(steps, "Default"))
      }
      rows.push(
        heading(path.includes("/agents/") ? "System prompt" : "SKILL.md"),
        ui.col({ h: 300, scrollY: true, w: "full" }, [
          ui.field({ editor: body, label: "Markdown", w: "full", minH: 295, multiline: true, readOnly: busy }),
        ]),
        ui.row({ gap: 8 }, [
          button("Back", () => run(() => leave(async () => {}))),
          button(doc.version ? "Save" : "Create agent", () =>
            run(async () => {
              doc = await rpc("save", {
                path,
                version: doc.version,
                body: body.Text(),
                model: model.Text(),
                steps: steps.Text(),
              })
              notice = "Saved · " + path
            }),
          ),
        ]),
      )
      if (path.startsWith(".opencode/agents/") && doc.version)
        rows.push(
          field(goal, "Task for this agent"),
          button("Start session", () => {
            if (dirty()) {
              notice = "Save changes first"
              update()
              return
            }
            execute("start", { agent: path.split("/")[2].slice(0, -3), text: goal.Text() }, "Start session", factory)
          }),
        )
    } else if (tab === "Flow") {
      rows.push(heading("Day shift   →   GitHub tickets   →   Night shift   →   Retro"))
      const names = ["Griller", "Spec writer", "Ticket cutter", "Planner", "Builder", "Reviewer", "Merger", "Retro"]
      const tasks = [
        "Clarify the idea",
        "Define done",
        "Split into tickets",
        "Order dependencies",
        "Implement & test",
        "Review the branch",
        "Merge & close",
        "Improve the process",
      ]
      for (const [i, id] of (data.agents || []).entries()) {
        if (i === 3)
          rows.push(
            button("↓  ready-for-agent  ·  GitHub Board", () =>
              run(async () => {
                tab = "Board"
                await load()
              }),
            ),
          )
        const open = () => edit(`.opencode/agents/${id}.md`)
        rows.push(
          ui.row({ w: "full", align: "center", gap: 12, pad: 10, radius: 10, fill: "surface-hover" }, [
            ui.icon(`${factory}:bot`, { size: 32, color: i < 3 ? "text-interactive" : "text-strong" }),
            ui.col({ grow: 1, gap: 3 }, [heading(`${i + 1}   ${names[i]}`), ui.text(tasks[i])]),
            button("OpenCode", open),
            button("Claude", () => edit(`.claude/agents/${id}.md`)),
          ]),
        )
      }
    } else if (tab === "Skills") {
      rows.push(field(filter, "Search project skills"))
      for (const path of data.skills || [])
        if (path.toLowerCase().includes(filter.Text().toLowerCase())) rows.push(button(path, () => edit(path)))
      if (rows.length === 1) rows.push(ui.text("No matching project skills."))
    } else if (tab === "Board") {
      rows.push(
        field(title, "Issue title"),
        field(details, "Acceptance criteria"),
        button("Create GitHub issue", () =>
          execute("ticket", { title: title.Text(), body: details.Text() }, "Create issue", factory),
        ),
      )
      if (board) {
        rows.push(heading("CI · GitHub Actions"))
        for (const check of board.checks || [])
          rows.push(
            button(`${check.conclusion || check.status} · ${check.displayTitle}`, () =>
              ctx.GetService("System").OpenExternal(check.url),
            ),
          )
        if (!board.checks?.length) rows.push(ui.text(board.checks ? "No workflows yet" : "CI unavailable"))
        rows.push(heading(`Open tickets · ${board.issues.length} · Start requires Orchestrator`))
        for (const issue of board.issues) {
          rows.push(button(`#${issue.number}  ${issue.title}`, () => ctx.GetService("System").OpenExternal(issue.url)))
          if (issue.labels.some((/** @type {any} */ l) => l.name === "ready-for-agent"))
            rows.push(
              button(`Start #${issue.number} in worktree`, () =>
                execute("startIssue", { number: issue.number }, `Start #${issue.number}`),
              ),
            )
        }
      }
    } else {
      rows.push(
        heading("Orchestrator · worktrees"),
        ui.text("Requires opencode-orchestrator. Open a session to follow its progress."),
      )
      if (workers && !workers.length) rows.push(ui.text("No workers yet"))
      for (const w of workers || [])
        rows.push(
          heading(w.title),
          ui.text(`${w.status} · ${w.agent} · ${w.model || "default"}`),
          ui.row({ gap: 6 }, [
            button("Session", () => tabs.Open({ sessionId: w.session })),
            ...["review", "merge", "stop"].map((m) => button(m, () => execute(m, { id: w.id }, m))),
          ]),
        )
    }
    return ui.col({ w: "full", h: "full", gap: 12, pad: 16 }, [
      heading("Software Factory"),
      ui.text(directory, { truncate: true }),
      ui.row({ gap: 8 }, [
        ui.tabs({
          value: tab,
          items: ["Flow", "Skills", "Board", "Runs"].map((id) => ({ id, label: id })),
          onChange: view.Handler((/** @type {any} */ e) =>
            run(() =>
              leave(async () => {
                tab = e.value
                await load()
              }),
            ),
          ),
        }),
        button("Refresh", () => run(() => leave(load))),
      ]),
      ui.text(busy ? "Working…" : notice),
      ui.col({ grow: 1, minH: 0, scrollY: true, gap: 10, w: "full" }, rows),
    ])
  }
  ctx.AddPanel({
    id: "factory",
    title: "Software Factory",
    icon: `${factory}:factory`,
    wide: true,
    width: 680,
    onFocus: (p) => show(p.directory),
    render: (view, p) => {
      if (directory !== p.directory) task.defer(() => show(p.directory))
      return view.Memo("factory", `${p.directory}:${changed.Version()}`, () => content(view))
    },
  })
  const toggle = () => layout.TogglePanel("factory")
  ctx.AddCommand({ id: "open", title: "Software Factory", run: toggle })
  ctx.AddSlot({
    id: "factory-link",
    at: "sidebar.section",
    order: -98,
    render: (view) =>
      ui.row(
        {
          gap: 8,
          px: 10,
          h: 28,
          align: "center",
          role: "button",
          label: "Software Factory",
          hover: "surface-hover",
          onPress: view.Handler(toggle),
        },
        [ui.icon(`${factory}:factory`, { size: 16 }), ui.text("Software Factory")],
      ),
  })
  server.OnEvent(`rpc.${fleet}.updated`).Connect(() => {
    if (tab === "Runs" && !busy) run(load)
  })
})
