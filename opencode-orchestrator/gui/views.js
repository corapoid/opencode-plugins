const ui = require("@opencode/ui");
const board = require("./board.js");

const STEPS = ["building", "validating", "review", "ready"];

/** Draws the three tabs. `app` holds the state and does the work. @param {any} app */
module.exports = (app) => {
    const { t, state } = app;

    /** @param {any} view @param {string} text @param {any} props */
    const button = (view, text, props) => {
        const { run, ...rest } = props;
        return ui.button({ text, size: "small", variant: "ghost", ...rest, onPress: view.Handler(run) });
    };

    /** @param {string} text */
    const muted = (text) => ui.text(text, { color: "text-weak", wrap: true });

    /** @param {any} view @param {string} title @param {string} error @param {() => void} retry */
    const failure = (view, title, error, retry) =>
        ui.col({ w: "full", gap: 8, align: "start" }, [muted(title), ui.text(error, { size: 12, color: "text-weak", wrap: true }), button(view, t("action.retry"), { variant: "neutral", run: retry })]);

    /** @param {any} worker */
    const who = (worker) => {
        const model = board.splitModel(worker.model);
        return [app.agentName(worker.agent), app.modelName(model.id), model.variant].filter(Boolean).join(" · ");
    };

    /** @param {any} view @param {any} worker */
    function card(view, worker) {
        const can = board.actions(worker);
        const busy = state.busy === worker.id;
        const links = [];
        if (worker.issue) links.push(button(view, t("tasks.number", { number: worker.issue }), { icon: "opencode-orchestrator:issue", label: t("action.issue.label", { number: worker.issue }), run: () => app.openIssue(worker.issue) }));
        if (worker.pr) links.push(button(view, `#${worker.pr.number}`, { icon: "opencode-orchestrator:pull", label: t("action.pr.label", { number: worker.pr.number }), run: () => app.openLink(worker.pr.url) }));
        const buttons = [button(view, t("action.open"), { label: t("action.open.label", { title: worker.title }), run: () => app.openSession(worker.session) })];
        if (worker.reviewer) buttons.push(button(view, t("action.reviewer"), { run: () => app.openSession(worker.reviewer) }));
        if (can.review) buttons.push(button(view, t("action.review"), { disabled: busy, run: () => app.review(worker) }));
        if (can.stop) buttons.push(button(view, t("action.stop"), { disabled: busy, label: t("action.stop.label", { title: worker.title }), run: () => app.stop(worker) }));
        if (can.merge) buttons.push(button(view, t("action.merge"), { variant: "primary", loading: busy, run: () => app.merge(worker) }));
        return ui.frame({ key: worker.id, direction: "col", w: "full", pad: 10, gap: 6, fill: "bg-base", border: worker.attention ? "status-warning" : "border-weak", borderWidth: 1, radius: 6 }, [
            ui.text(worker.title, { weight: "medium", wrap: true, maxLines: 2 }),
            ui.row({ w: "full", gap: 4, align: "center", wrap: true }, [ui.badge({ text: t(`status.${worker.status}`), variant: board.variant(worker.status) }), ...links]),
            worker.note ? ui.text(worker.note, { size: 12, color: "text-weak", maxLines: 3, wrap: true }) : null,
            worker.kept ? ui.text(t("kept", { reason: worker.kept }), { size: 12, color: "text-weak", maxLines: 2, wrap: true }) : null,
            ui.text(who(worker), { size: 11, color: "text-weaker", truncate: true, w: "full" }),
            ui.row({ w: "full", gap: 2, align: "center", wrap: true }, buttons),
        ].filter(Boolean));
    }

    /** @param {any} view */
    function boardTab(view) {
        if (state.error && !state.workers) return failure(view, t("load.failed"), state.error, app.refresh);
        if (!state.workers) return state.brief ? ui.box({}) : muted(t("loading"));
        const columns = board.columns(state.workers);
        return ui.col({ w: "full", grow: 1, minH: 0, gap: 12 }, [
            state.workers.length ? null : muted(t("board.empty")),
            ui.row({ w: "full", grow: 1, minH: 0, gap: 10, scrollX: true, align: "stretch" }, columns.map((item) =>
                ui.col({ key: item.column, grow: 1, minW: 196, w: 196, h: "full", pad: 8, gap: 8, fill: "surface-1", radius: 8 }, [
                    ui.row({ w: "full", gap: 6, align: "center" }, [
                        ui.text(t(`column.${item.column}`), { weight: "medium", truncate: true }),
                        ui.text(String(item.count), { size: 12, color: "text-weak" }),
                    ]),
                    ui.col({ w: "full", grow: 1, minH: 0, gap: 8, scrollY: true }, item.workers.map((worker) => card(view, worker))),
                ]),
            )),
        ].filter(Boolean));
    }

    /** @param {any} view @param {any} issue */
    function task(view, issue) {
        const worker = board.workerOf(state.workers || [], issue.number);
        const busy = state.busy === `issue:${issue.number}`;
        const facts = [
            `#${issue.number}`,
            t("tasks.by", { author: issue.author }),
            issue.assignees.length ? app.I18n.List(issue.assignees) : t("tasks.unassigned"),
            issue.comments ? t("tasks.comments", { count: issue.comments }) : "",
            issue.updatedAt ? app.ago(issue.updatedAt) : "",
        ].filter(Boolean).join(" · ");
        const right = [];
        if (worker) right.push(ui.badge({ text: t(`status.${worker.status}`), variant: board.variant(worker.status) }), button(view, t("action.open"), { label: t("action.open.label", { title: worker.title }), run: () => app.openSession(worker.session) }));
        if (issue.state === "open" && board.canStart(worker))
            right.push(button(view, t("action.start"), { variant: "neutral", loading: busy, disabled: Boolean(state.busy) && !busy, label: t("action.start.label", { title: issue.title }), run: () => app.start(issue) }));
        return ui.row({ key: String(issue.number), w: "full", px: 12, py: 10, gap: 12, align: "center" }, [
            ui.col({ grow: 1, minW: 0, gap: 4 }, [
                ui.row({ w: "full", gap: 6, align: "center", role: "link", label: t("action.issue.label", { number: issue.number }), cursor: "pointer", hoverGroup: true, onPress: view.Handler(() => app.openLink(issue.url)) }, [
                    ui.text(issue.title, { weight: "medium", truncate: true, hoverGroupColor: "text-strong" }),
                    ...issue.labels.slice(0, 3).map((/** @type {string} */ label) => ui.badge({ text: label })),
                ]),
                ui.text(facts, { size: 12, color: "text-weak", truncate: true }),
            ]),
            ui.row({ gap: 6, align: "center" }, right),
        ]);
    }

    /** @param {any} view */
    function tasksTab(view) {
        const tasks = state.tasks;
        const list = () => {
            if (tasks.error && !tasks.issues) return failure(view, t("load.tasks.failed"), tasks.error, app.loadTasks);
            if (!tasks.issues) return muted(t("loading"));
            if (!tasks.issues.length) return muted(t(`tasks.empty.${tasks.state}`));
            const rows = tasks.issues.flatMap((/** @type {any} */ issue, /** @type {number} */ index) => (index ? [ui.divider(), task(view, issue)] : [task(view, issue)]));
            return ui.col({ w: "full", grow: 1, minH: 0, gap: 12, scrollY: true, align: "start" }, [
                ui.col({ w: "full", border: "border-weak", borderWidth: 1, radius: 8 }, rows),
                tasks.next ? button(view, t("action.more"), { variant: "neutral", loading: tasks.loading, run: app.moreTasks }) : null,
            ].filter(Boolean));
        };
        return ui.col({ w: "full", grow: 1, minH: 0, gap: 12 }, [
            ui.row({ w: "full", gap: 10, align: "center" }, [
                ui.segmented({ value: tasks.state, showLabels: true, items: [{ id: "open", label: t("tasks.open") }, { id: "closed", label: t("tasks.closed") }], onChange: view.Handler((/** @type {any} */ event) => app.showTasks(event.value)) }),
                ui.text(tasks.issues ? t("tasks.count", { count: tasks.total }) : "", { size: 12, color: "text-weak", grow: 1 }),
                button(view, t("action.refresh"), { loading: tasks.loading && Boolean(tasks.issues), run: app.loadTasks }),
            ]),
            list(),
        ]);
    }

    /** @param {any} view @param {string} step */
    function stepRow(view, step) {
        const { settings, agents } = state.setup;
        const own = settings.stages[step];
        const model = board.splitModel(own.model);
        const known = state.setup.models.find((/** @type {any} */ item) => item.id === model.id);
        const later = step === "validating" || step === "ready";
        const disabled = step === "ready" && !settings.finalCheck;
        const options = [
            { value: "", label: t(later ? "settings.agent.same" : step === "review" ? "settings.agent.default.review" : "settings.agent.default") },
            ...agents.map((/** @type {any} */ agent) => ({ value: agent.id, label: agent.name })),
        ];
        // An agent that was removed still has to show, or the row would say that the default works here.
        if (own.agent && !agents.some((/** @type {any} */ agent) => agent.id === own.agent)) options.push({ value: own.agent, label: t("settings.missing", { name: own.agent }) });
        const modelText = !model.id ? t(later ? "settings.model.same" : "settings.model.default") : known ? known.name : t("settings.missing", { name: model.id });
        return ui.settingsRow({ id: step, title: t(`settings.${step}`), description: t(`settings.${step}.note`) }, ui.col({ gap: 6, align: "end" }, [
            ui.select({ value: own.agent || "", options, disabled, onChange: view.Handler((/** @type {any} */ event) => app.setStage(step, { ...own, agent: event.value || undefined })) }),
            ui.row({ gap: 6, align: "center" }, [
                button(view, modelText, { variant: "neutral", disabled, label: `${t("settings.model")}: ${modelText}`, run: () => app.pickModel(step) }),
                known && known.variants.length
                    ? ui.select({ value: model.variant, disabled, options: [{ value: "", label: t("settings.variant.default") }, ...known.variants.map((/** @type {string} */ id) => ({ value: id, label: id }))], onChange: view.Handler((/** @type {any} */ event) => app.setStage(step, { ...own, model: event.value ? `${model.id}#${event.value}` : model.id })) })
                    : null,
            ].filter(Boolean)),
        ]));
    }

    /** @param {any} view */
    function settingsTab(view) {
        if (state.setupError && !state.setup) return failure(view, t("load.settings.failed"), state.setupError, app.loadSetup);
        if (!state.setup) return state.brief ? ui.box({}) : muted(t("loading"));
        const { settings } = state.setup;
        /** @param {string} id @param {string} key */
        const toggle = (id, key) => ui.settingsRow({ id, title: t(`settings.${id}`), description: t(`settings.${id}.note`) }, ui.switch({ label: t(`settings.${id}`), checked: settings[key], onChange: view.Handler((/** @type {any} */ event) => app.saveSettings({ ...settings, [key]: event.checked })) }));
        return ui.col({ w: "full", grow: 1, minH: 0, gap: 16, scrollY: true }, [
            ui.settingsList({ title: t("settings.steps") }, STEPS.map((step) => stepRow(view, step))),
            muted(t("settings.steps.note")),
            ui.settingsList({ title: t("settings.auto") }, [toggle("auto_review", "autoReview"), toggle("final_check", "finalCheck")]),
        ]);
    }

    /** The project's name, or a choice of projects where no session says which one it is. @param {any} view @param {string} directory @param {boolean} choose */
    function project(view, directory, choose) {
        const known = state.projects.find((/** @type {any} */ item) => item.directory === directory);
        const name = known ? known.name : directory.split("/").pop() || "";
        if (!choose || (known && state.projects.length < 2) || !state.projects.length) return ui.text(name, { color: "text-weak", truncate: true });
        return ui.select({ value: directory, placeholder: t("board.pick_project"), options: state.projects.map((/** @type {any} */ item) => ({ value: item.directory, label: item.name })), onChange: view.Handler((/** @type {any} */ event) => app.show(event.value)) });
    }

    /** @param {any} view @param {string} directory @param {boolean} [choose] */
    return (view, directory, choose = false) => {
        const tabs = ui.tabs({ value: state.tab, size: "small", items: ["board", "tasks", "settings"].map((id) => ({ id, label: t(`tab.${id}`) })), onChange: view.Handler((/** @type {any} */ event) => app.openTab(event.value)) });
        const body = !directory ? (state.brief ? ui.box({}) : muted(t("board.no_project"))) : state.tab === "tasks" ? tasksTab(view) : state.tab === "settings" ? settingsTab(view) : boardTab(view);
        return [
            ui.row({ w: "full", gap: 12, align: "center" }, [tabs, ui.spacer(), project(view, directory, choose)]),
            body,
        ];
    };
};
