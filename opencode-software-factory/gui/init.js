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
  /** @type {{name:string,path:string,category:string,description:string}[]} */
  let skills = []
  const collapsed = new Set()
  /** @param {string} path */
  const sourceOf = (path) =>
    path.startsWith(".agents/") ? "Shared" : path.startsWith(".claude/") ? "Claude" : "OpenCode"
  const allowedPaths = ctx.CreateEditor()
  const extraLabel = ctx.CreateEditor()
  const fileLimit = ctx.CreateEditor()
  let copilot = "detect",
    settingsOpen = false
  const policyDraft = () => ({
    paths: allowedPaths
      .Text()
      .split(",")
      .map((s) => s.trim()),
    label: extraLabel.Text().trim(),
    maxFiles: Number(fileLimit.Text()),
    copilot,
  })
  const changedPolicy = () =>
    settingsOpen &&
    pilot &&
    (pilot.policy.paths.join(",") !== policyDraft().paths.join(",") ||
      pilot.policy.label !== policyDraft().label ||
      pilot.policy.maxFiles !== policyDraft().maxFiles ||
      pilot.policy.copilot !== copilot)
  filter.Changed.Connect(update)
  let runtime = "OpenCode",
    composing = false,
    metadata = false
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
  /** @type {any} */
  let pilot = null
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
    if (settingsOpen || tab === "Pilot") {
      pilot = await rpc("pilot", { action: "status" })
      if (settingsOpen) {
        allowedPaths.SetText(pilot.policy.paths.join(", "))
        extraLabel.SetText(pilot.policy.label)
        fileLimit.SetText(String(pilot.policy.maxFiles))
        copilot = pilot.policy.copilot
      }
    } else if (tab === "Board") board = await rpc("board", {})
    else if (tab === "Runs") workers = (await rpc("list", {}, fleet)).workers
    else if (tab === "Skills") skills = (await rpc("library", {})).cards
    else data = await rpc("catalog", {})
  }
  /** @param {string} dir */
  function show(dir) {
    if (dir === directory) return
    generation++
    directory = dir
    data = {}
    skills = []
    collapsed.clear()
    tab = "Flow"
    settingsOpen = false
    composing = false
    notice = ""
    busy = false
    board = workers = doc = pilot = null
    for (const editor of [body, goal, title, details, filter]) editor.SetText("")
    if (dir) run(load)
    else update()
  }
  /** @param {()=>Promise<void>} next */
  async function leave(next) {
    const mine = generation
    if (
      changedPolicy() &&
      !(await dialog.ConfirmAsync({
        title: "Discard settings?",
        body: "Unsaved merge and review rules will be lost.",
        confirmLabel: "Discard",
      }))
    )
      return
    if (dirty() && !(await dialog.ConfirmAsync({ title: "Discard changes?", body: doc.path, confirmLabel: "Discard" })))
      return
    if (mine !== generation) return
    doc = null
    settingsOpen = false
    await next()
  }
  /** @param {string} path */
  function edit(path) {
    run(() =>
      leave(async () => {
        doc = await rpc("read", { path })
        metadata = false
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
        composing = false
        title.SetText("")
        details.SetText("")
      } else tab = "Runs"
      notice = result.url || `${label} · ${result.id}`
      await load()
    })
  }
  /** @param {any} view @param {number} width */
  function content(view, width) {
    const openSettings = !settingsOpen
    const compact = width < 460
    const pad = compact ? 12 : 22
    /** @param {string} text @param {()=>void} action */
    const button = (text, action, primary = false) =>
      ui.button({
        text,
        variant: primary ? "primary" : "ghost",
        size: "small",
        disabled: busy,
        onPress: view.Handler(action),
      })
    /** @param {string} s */
    const heading = (s) => ui.text(s, { weight: "medium", size: 14, color: "text-strong", truncate: true })
    /** @param {string} s */
    const hint = (s) => ui.text(s, { size: 12, color: "text-weak", truncate: true })
    /** @param {string} label */
    const section = (label) =>
      ui.row({ mt: 12, mb: 4, align: "center", gap: 12 }, [
        ui.text(label, { size: 12, weight: "medium", color: "text-weak" }),
        ui.box({ grow: 1, h: 1, fill: "border-weak" }),
      ])
    /** @param {string} label @param {string} detail @param {()=>void} open */
    const item = (label, detail, open, mark = "") =>
      ui.row(
        {
          w: "full",
          align: "center",
          gap: 12,
          px: 8,
          py: 9,
          radius: 8,
          role: "button",
          label,
          help: detail,
          hover: "surface-hover",
          press: "surface-press",
          onPress: view.Handler(open),
        },
        [
          mark
            ? ui.row({ w: 32, h: 32, center: true, radius: 9, fill: "surface-1" }, [
                ui.icon(`${factory}:${mark}`, { size: 18, color: "text-interactive" }),
              ])
            : null,
          ui.col({ minW: 0, grow: 1, gap: 3 }, [heading(label), detail ? hint(detail) : null]),
          ui.icon("arrow-right", { size: 14, color: "icon-weak" }),
        ],
      )
    /** @param {any} editor @param {string} label */
    const field = (editor, label) => ui.field({ editor, label, placeholder: label, w: "full", readOnly: busy })
    const rows = []
    if (doc) {
      const path = doc.path
      const agent = path.includes("/agents/")
      const name = agent ? path.split("/")[2].slice(0, -3) : "/" + path.split("/")[2]
      rows.push(
        ui.row({ align: "center", gap: 8 }, [
          button("← Back", () => run(() => leave(async () => {}))),
          ui.col({ grow: 1, minW: 0 }, [heading(name)]),
          button(metadata ? "Hide details" : "Details", () => {
            metadata = !metadata
            update()
          }),
        ]),
      )
      if (!agent) {
        const copies = skills.filter((s) => s.name === path.split("/")[2])
        if (copies.length > 1)
          rows.push(
            ui.segmented({
              value: path,
              showLabels: true,
              label: "Edit source",
              items: copies.map((s) => ({ id: s.path, label: sourceOf(s.path) })),
              onChange: view.Handler((/** @type {any} */ e) => {
                if (e.value !== path) edit(e.value)
              }),
            }),
          )
        rows.push(hint(path))
      }
      if (metadata)
        rows.push(
          ui.col({ gap: 8, pad: 12, radius: 8, fill: "surface-1" }, [
            hint(path),
            ui.text(doc.header, { size: 12, wrap: true, color: "text-weak" }),
          ]),
        )
      if (path.includes("/agents/")) {
        rows.push(
          ui.row({ gap: 12, w: "full" }, [
            ui.col({ grow: 1, minW: 0, gap: 6 }, [hint(runtime + " model"), field(model, "Inherit")]),
            path.startsWith(".opencode")
              ? ui.col({ w: 88, gap: 6 }, [hint("Step limit"), field(steps, "Default")])
              : null,
          ]),
        )
      }
      rows.push(
        section(agent ? "System prompt" : "Instructions"),
        ui.col({ h: 300, scrollY: true, w: "full" }, [
          ui.field({ editor: body, label: "Markdown", w: "full", minH: 295, multiline: true, readOnly: busy }),
        ]),
        ui.row({ gap: 8 }, [
          ui.box({ grow: 1 }),
          button(
            doc.version ? "Save" : "Create agent",
            () =>
              run(async () => {
                doc = await rpc("save", {
                  path,
                  version: doc.version,
                  body: body.Text(),
                  model: model.Text(),
                  steps: steps.Text(),
                })
                notice = "Saved"
              }),
            true,
          ),
        ]),
      )
      if (path.startsWith(".opencode/agents/") && doc.version)
        rows.push(
          section("New session"),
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
    } else if (!settingsOpen && tab === "Flow") {
      const picker = ui.segmented({
        value: runtime,
        showLabels: true,
        items: ["OpenCode", "Claude"].map((id) => ({ id, label: id })),
        onChange: view.Handler((/** @type {any} */ e) => {
          if (!busy) {
            runtime = e.value
            update()
          }
        }),
      })
      rows.push(ui.row({ align: "center", gap: 8 }, [ui.col({ grow: 1, minW: 0 }, [heading("Agents")]), picker]))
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
        if (i === 0) rows.push(section("Day shift  ·  Planning"))
        if (i === 3) rows.push(section("Night shift  ·  Delivery"))
        if (i === 7) rows.push(section("Retrospective"))
        const open = () => edit(`.${runtime.toLowerCase()}/agents/${id}.md`)
        rows.push(item(names[i], tasks[i], open, id))
      }
    } else if (!settingsOpen && tab === "Skills") {
      const query = filter.Text().trim().toLowerCase().replace(/^\//, "")
      const byName = new Map()
      for (const s of skills) {
        if (!`${s.name} ${s.description} ${s.category} ${s.path} ${sourceOf(s.path)}`.toLowerCase().includes(query))
          continue
        if (!byName.has(s.name)) byName.set(s.name, s)
      }
      const matches = Array.from(byName.values())
      const columns = width >= 750 ? 3 : width >= 460 ? 2 : 1
      const icons = {
        Planning: "planner",
        "Design & code": "builder",
        "Review & testing": "reviewer",
        "Writing & docs": "spec-writer",
        "Research & learning": "griller",
        Workflow: "merger",
        Other: "bot",
      }
      for (const [category, icon] of Object.entries(icons)) {
        const group = matches.filter((s) => s.category === category).sort((a, b) => a.name.localeCompare(b.name))
        if (!group.length) continue
        const folded = !query && collapsed.has(category)
        rows.push(
          ui.row(
            {
              w: "full",
              align: "center",
              gap: 8,
              mt: 10,
              mb: 6,
              h: 28,
              radius: 6,
              px: 4,
              ...(query
                ? {}
                : {
                    role: "button",
                    label: category,
                    hover: "surface-hover",
                    onPress: view.Handler(() => {
                      if (folded) collapsed.delete(category)
                      else collapsed.add(category)
                      update()
                    }),
                  }),
            },
            [
              heading(category),
              hint(String(group.length)),
              ui.box({ grow: 1 }),
              query ? null : hint(folded ? "＋" : "−"),
            ],
          ),
        )
        if (folded) continue
        for (let i = 0; i < group.length; i += columns) {
          const tiles = group.slice(i, i + columns).map((s) => {
            const source = skills
              .filter((c) => c.name === s.name)
              .map((c) => sourceOf(c.path))
              .join(" · ")
            return ui.col(
              {
                key: s.path,
                w: 0,
                grow: 1,
                minW: 0,
                h: 114,
                pad: 12,
                gap: 9,
                radius: 12,
                border: "border-weak",
                borderWidth: 1,
                fill: "bg-base",
                hover: "surface-hover",
                press: "surface-press",
                role: "button",
                label: `/${s.name} · ${source}`,
                help: `${s.description}\n${s.path}`,
                onPress: view.Handler(() => edit(s.path)),
              },
              [
                ui.row({ w: "full", gap: 8, align: "center" }, [
                  ui.icon(`${factory}:${icon}`, { size: 16, color: "text-interactive" }),
                  ui.col({ grow: 1, minW: 0 }, [heading("/" + s.name)]),
                ]),
                ui.text(s.description || "Open skill instructions", {
                  size: 12,
                  color: "text-weak",
                  wrap: true,
                  maxLines: 2,
                  w: "full",
                }),
                ui.row({ grow: 1, align: "end", w: "full" }, [
                  ui.text(source, { size: 11, color: "text-weaker" }),
                  ui.box({ grow: 1 }),
                  ui.icon("arrow-right", { size: 13, color: "icon-weak" }),
                ]),
              ],
            )
          })
          while (tiles.length < columns) tiles.push(ui.box({ w: 0, grow: 1 }))
          rows.push(ui.row({ w: "full", gap: 10, mb: 8 }, tiles))
        }
      }
      if (!matches.length && !busy)
        rows.push(
          ui.col({ pad: 18, gap: 10 }, [
            heading(query ? "No matching skills" : "No project skills"),
            query
              ? button("Clear search", () => filter.SetText(""))
              : hint("Add a SKILL.md under .agents/skills/<name>/"),
          ]),
        )
    } else if (settingsOpen || tab === "Pilot") {
      /** @param {string} action @param {string} label */
      const control = (action, label, primary = false) =>
        button(
          label,
          () => {
            const mine = generation
            run(async () => {
              if (changedPolicy() && ["auto", "supervised", "resume"].includes(action))
                throw Error("Save settings before enabling Autopilot.")
              const warning =
                action === "stop"
                  ? "Stop assigned workers and retire this run. Issues and PRs stay on GitHub."
                  : action === "manual" || action === "pause"
                    ? "Stop dispatch. Active workers continue."
                    : `Watch your own issues labelled factory:autopilot. Creates issues, runs agents with project permissions and publishes PRs. Model usage may cost money. ${action === "auto" || (action === "resume" && pilot.mode === "auto") ? "Automatic merge for: " + pilot.policy.paths.join(", ") + " · up to " + pilot.policy.maxFiles + " files · easy-to-undo " + pilot.policy.label : "Merges require confirmation."}`
              if (
                !(await dialog.ConfirmAsync({
                  title: label,
                  body: directory + "\n\n" + warning,
                  confirmLabel: label,
                })) ||
                mine !== generation
              )
                return
              pilot = await rpc("pilot", { action })
            })
          },
          primary,
        )
      if (pilot) {
        const current = pilot.run
        if (settingsOpen) rows.push(heading("Software Factory settings"), hint(directory))
        rows.push(
          heading(
            `Autopilot  ·  ${pilot.mode === "manual" ? "Off" : pilot.paused ? "Paused" : pilot.running ? "Working" : "Watching"}`,
          ),
          ui.text(
            "Label your issue factory:autopilot. Supervised requires a human merge. Auto applies the saved PR rules.",
            { wrap: true, size: 12, color: "text-weak" },
          ),
          ui.row({ gap: 6, my: 8 }, [
            control("supervised", "Supervised", pilot.mode === "supervised"),
            control("auto", "Auto", pilot.mode === "auto"),
            control("manual", "Off", pilot.mode === "manual"),
          ]),
        )
        if (pilot.mode !== "manual")
          rows.push(
            ui.row({ gap: 6 }, [
              pilot.paused ? control("resume", "Resume") : control("pause", "Pause"),
              control("stop", "Stop run"),
            ]),
          )
        if (settingsOpen) {
          /** @param {string} text */
          const note = (text) => ui.text(text, { wrap: true, size: 12, color: "text-weak" })
          rows.push(
            section("Automatic merge · Pilot PRs"),
            note(
              "All files must match. Separate exact paths or directory prefixes ending in / with commas. docs/ permits Markdown only.",
            ),
            field(allowedPaths, "README.md, docs/"),
            hint("Additional required label"),
            field(extraLabel, "Optional, e.g. factory:merge"),
            hint("Maximum changed files · 1–100"),
            field(fileLimit, "20"),
            note(
              "Requires easy-to-undo, current reviewer approval, clean PR and green typecheck, unit, integration and E2E checks. Hard-to-undo, deletions, renames, API and migration paths are excluded.",
            ),
            section("GitHub Copilot review"),
            ui.segmented({
              value: copilot,
              showLabels: true,
              items: [
                { id: "detect", label: "Detect on PR" },
                { id: "required", label: "Always request" },
              ],
              onChange: view.Handler((/** @type {any} */ e) => {
                if (!busy) {
                  copilot = e.value
                  update()
                }
              }),
            }),
            note(
              "Detect follows Copilot requests and reviews on the PR. Always request also starts the first review. Each new commit needs a fresh result.",
            ),
            ui.row({ mt: 12, gap: 8 }, [
              button(
                "Save settings",
                () => {
                  const mine = generation,
                    draft = policyDraft()
                  run(async () => {
                    if (
                      !(await dialog.ConfirmAsync({
                        title: "Save project settings?",
                        body: `${directory}\n\nAllowed: ${draft.paths.join(", ")}\nUp to ${draft.maxFiles} files · easy-to-undo ${draft.label}\nCopilot: ${draft.copilot}\nChanges apply to open Pilot PRs.`,
                        confirmLabel: "Save",
                      })) ||
                      mine !== generation
                    )
                      return
                    pilot = await rpc("configure", draft)
                    notice = "Settings saved"
                  })
                },
                true,
              ),
            ]),
          )
        } else if (current) {
          const jobs = current.jobs
          const done = jobs.filter((/** @type {any} */ j) => j.state === "merged").length
          rows.push(section(`#${current.parent}  ·  ${done}/${jobs.length} merged`), heading(current.title))
          for (const j of jobs) {
            const name = `${j.issue ? "#" + j.issue + "  " : ""}${j.title}`
            const status = j.note || j.state
            rows.push(
              j.session ? item(name, status, () => tabs.Open({ sessionId: j.session })) : hint(`${name}  ·  ${status}`),
            )
          }
          if (current.checks) {
            rows.push(section("Acceptance · default branch"))
            for (const check of current.checks) rows.push(hint(`${check.conclusion} · ${check.name}`))
          }
          if (current.summary) rows.push(section("Retrospective"), ui.text(current.summary, { wrap: true, size: 12 }))
        }
        if (!settingsOpen) {
          rows.push(section("Activity · UTC"))
          for (const entry of pilot.log) rows.push(ui.text(entry, { wrap: true, size: 12, color: "text-weak" }))
        }
      }
    } else if (tab === "Board") {
      rows.push(
        ui.row({ align: "center" }, [
          ui.col({ grow: 1 }, [heading("GitHub")]),
          button(
            composing ? "Close" : "+ New issue",
            () => {
              composing = !composing
              update()
            },
            !composing,
          ),
        ]),
      )
      if (composing)
        rows.push(
          field(title, "Issue title"),
          field(details, "Acceptance criteria"),
          button(
            "Create GitHub issue",
            () => execute("ticket", { title: title.Text(), body: details.Text() }, "Create issue", factory),
            true,
          ),
        )
      if (board) {
        rows.push(section("GitHub Actions"))
        for (const check of board.checks || [])
          rows.push(
            item(check.displayTitle, check.conclusion || check.status, () =>
              ctx.GetService("System").OpenExternal(check.url),
            ),
          )
        if (!board.checks?.length) rows.push(ui.text(board.checks ? "No workflows yet" : "CI unavailable"))
        rows.push(section(`Open issues  ·  ${board.issues.length}`))
        if (!board.issues.length) rows.push(hint("No open issues."))
        for (const issue of board.issues) {
          rows.push(
            item(
              issue.title,
              `#${issue.number}  ${issue.labels.map((/** @type {any} */ l) => l.name).join(" · ")}`,
              () => ctx.GetService("System").OpenExternal(issue.url),
            ),
          )
          if (issue.labels.some((/** @type {any} */ l) => l.name === "ready-for-agent"))
            rows.push(
              button(`Start #${issue.number} in worktree`, () =>
                execute("startIssue", { number: issue.number }, `Start #${issue.number}`),
              ),
            )
        }
      }
    } else {
      rows.push(section("Orchestrator  ·  Worktrees"))
      if (workers && !workers.length) rows.push(hint("Start a ready issue from Board to see it here."))
      if (!workers && !busy) rows.push(hint("Install or enable opencode-orchestrator."))
      for (const w of workers || [])
        rows.push(
          item(w.title, `${w.status} · ${w.agent} · ${w.model || "default"}`, () =>
            tabs.Open({ sessionId: w.session }),
          ),
          ui.row({ gap: 6 }, [
            ...["Review", "Merge", "Stop"].map((m) => button(m, () => execute(m.toLowerCase(), { id: w.id }, m))),
          ]),
          ui.divider(),
        )
    }
    return ui.col({ w: "full", h: "full", gap: 10, px: pad, pt: 16, pb: 8, fill: "bg-base" }, [
      ui.row({ align: "center", gap: 10 }, [
        ui.icon(`${factory}:factory`, { size: 18, color: "text-strong" }),
        ui.text("Factory", { size: 17, weight: "medium", color: "text-strong" }),
        ui.col({ grow: 1, minW: 0 }, [hint(directory.split(/[\\/]/).filter(Boolean).pop() || directory)]),
        button(settingsOpen ? "Done" : "Settings", () =>
          run(() =>
            leave(async () => {
              settingsOpen = openSettings
              if (settingsOpen) pilot = null
              await load()
            }),
          ),
        ),
        settingsOpen ? null : button("Refresh", () => run(() => leave(load))),
      ]),
      settingsOpen
        ? null
        : ui.tabs({
            size: "small",
            value: tab,
            items: ["Flow", "Skills", "Board", "Runs", "Pilot"].map((id) => ({ id, label: id })),
            onChange: view.Handler((/** @type {any} */ e) =>
              run(() =>
                leave(async () => {
                  tab = e.value
                  await load()
                }),
              ),
            ),
          }),
      ui.divider(),
      !settingsOpen && !doc && tab === "Skills"
        ? ui.field({
            editor: filter,
            icon: "magnifying-glass",
            placeholder: `Search ${new Set(skills.map((s) => s.name)).size} skills`,
            label: "Search skills",
            clearable: true,
            w: "full",
          })
        : null,
      busy || notice ? ui.text(busy ? "Working…" : notice, { size: 12, wrap: true, color: "text-weak" }) : null,
      ui.col(
        {
          key: settingsOpen ? "settings" : doc?.path || tab,
          grow: 1,
          minH: 0,
          scrollY: true,
          gap: doc || settingsOpen ? 10 : 2,
          w: "full",
          pb: 18,
        },
        rows,
      ),
    ])
  }
  ctx.AddPanel({
    id: "factory",
    title: "Software Factory",
    icon: `${factory}:factory`,
    wide: true,
    width: 520,
    onFocus: (p) => show(p.directory),
    render: (view, p) => {
      if (directory !== p.directory) task.defer(() => show(p.directory))
      return view.Memo("factory", `${p.directory}:${p.width}:${changed.Version()}`, () => content(view, p.width))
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
    if (!settingsOpen && tab === "Runs" && !busy) run(load)
  })
  server.OnEvent(`rpc.${factory}.pilot`).Connect(() => {
    if (!settingsOpen && tab === "Pilot" && !busy) run(load)
  })
})
