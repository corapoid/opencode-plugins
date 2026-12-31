const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const board = require("./board.js");
const views = require("./views.js");
const pages = require("./page.js");

const RPC = "opencode-orchestrator";

module.exports = plugin.defineWindow((ctx) => {
    const Server = ctx.GetService("Server");
    const Sessions = ctx.GetService("Sessions");
    const Layout = ctx.GetService("Layout");
    const Tabs = ctx.GetService("Tabs");
    const Dialog = ctx.GetService("Dialog");
    const Toast = ctx.GetService("Toast");
    const System = ctx.GetService("System");
    const I18n = ctx.GetService("I18n");
    const App = ctx.GetService("App");
    const Commands = ctx.GetService("Commands");
    const Composer = ctx.GetService("Composer");
    const changed = ctx.CreateSignal();

    /** @param {string} key @param {any} [args] */
    const t = (key, args) => I18n.T(key, args);
    /** What is added with a title keeps it, so it is added again when the language changes. @param {() => any} add */
    const named = (add) => {
        let added = add();
        I18n.Changed.Connect(() => {
            added.Withdraw();
            added = add();
        });
    };

    const noTasks = (state = "open") => ({ state, issues: /** @type {any[] | null} */ (null), total: 0, next: "", error: "", loading: false });
    /** What belongs to one project. `setup` is its steps, and the agents and models to choose from. */
    const fresh = () => ({ workers: /** @type {any[] | null} */ (null), error: "", tasks: noTasks(), setup: /** @type {any} */ (null), setupError: "" });
    /** `busy` is the worker or issue whose action is on its way, so it isn't sent twice. */
    const state = { directory: "", tab: "board", busy: "", brief: 0, projects: /** @type {{ directory: string, name: string }[]} */ ([]), ...fresh() };

    /** The answer of a method, or the reason it gave in the user's language. @param {string} method @param {any} input */
    async function call(method, input) {
        const { directory } = state;
        const send = () => Server.RpcAsync(RPC, method, input, { directory });
        let answer = await send();
        // The server is still loading the plugins of a project that was not used yet. Nothing has run then.
        for (let tries = 0; tries < 20 && !answer.ok && JSON.stringify(answer.json || "").includes("rpc.unavailable") && directory === state.directory; tries++) {
            await task.wait(0.5);
            answer = await send();
        }
        const json = answer.json || {};
        // The user went to another project meanwhile.
        const stale = directory !== state.directory;
        if (answer.ok) return { stale, value: json.output || json.data || json, error: "" };
        const failed = json.error && typeof json.error === "object" ? json.error : json;
        const code = failed.data && failed.data.code;
        const error = code && I18n.Has(`error.${code}`) ? t(`error.${code}`, failed.data.params) : failed.message || answer.error || t("load.silent");
        return { stale, value: null, error };
    }

    /** Most is there at once. Until this has passed, nothing says that it is still loading, as that would only flash. */
    function waitBriefly() {
        const mine = ++state.brief;
        task.delay(0.4, () => {
            if (mine !== state.brief) return;
            state.brief = 0;
            changed.Fire();
        });
    }

    let attempt = 0;
    async function load() {
        const mine = ++attempt;
        if (!state.directory) return;
        const { stale, value, error } = await call("list", { lang: I18n.Locale().id });
        if (stale || mine !== attempt) return;
        if (value) state.workers = value.workers || [];
        state.error = error;
        changed.Fire();
    }

    /** @param {string} [after] */
    async function loadTasks(after) {
        const tasks = state.tasks;
        if (tasks.loading || !state.directory) return;
        tasks.loading = true;
        changed.Fire();
        const { stale, value, error } = await call("issues", { state: tasks.state, ...(after ? { after } : {}) });
        tasks.loading = false;
        if (stale || tasks !== state.tasks) return;
        tasks.error = error;
        if (value) {
            tasks.issues = after ? [...(tasks.issues || []), ...value.issues] : value.issues;
            tasks.total = value.total;
            tasks.next = value.next || "";
        } else if (tasks.issues) Toast.Show({ title: t("load.tasks.failed"), description: error, variant: "error" });
        changed.Fire();
    }

    async function loadSetup() {
        if (!state.directory) return;
        const { stale, value, error } = await call("settings", {});
        if (stale) return;
        if (value) state.setup = value;
        state.setupError = error;
        changed.Fire();
    }

    /** @param {any} settings */
    async function saveSettings(settings) {
        const { directory, setup } = state;
        const before = setup.settings;
        setup.settings = settings;
        changed.Fire();
        const { error } = await call("saveSettings", { settings });
        if (!error) return;
        setup.settings = before;
        Toast.Show({ title: t("toast.failed"), description: error, variant: "error" });
        if (directory === state.directory) changed.Fire();
    }

    /** @param {string} directory */
    function show(directory) {
        if (directory === state.directory) return;
        Object.assign(state, { directory, busy: "" }, fresh());
        waitBriefly();
        changed.Fire();
        task.spawn(load);
        // Names of the models on the cards come with the steps.
        task.spawn(loadSetup);
        if (state.tab === "tasks") task.spawn(() => loadTasks());
    }

    /** The user's repositories, the last used first. */
    async function loadProjects() {
        const answer = await Server.RequestAsync("GET", "/api/project");
        const all = answer.ok ? (answer.json && answer.json.data) || answer.json : null;
        if (!Array.isArray(all)) return;
        state.projects = all
            .filter((item) => item.vcs && !item.time.archived)
            .sort((a, b) => b.time.active - a.time.active)
            .map((item) => ({ directory: item.canonical, name: item.name || item.canonical.split("/").pop() }));
        changed.Fire();
    }

    /** @param {string} tab */
    function openTab(tab) {
        state.tab = tab;
        changed.Fire();
        if (tab === "tasks") task.spawn(() => loadTasks());
        if (tab === "settings") task.spawn(loadSetup);
    }

    /** Asks in a dialog, which takes the place of the board's own, and brings that one back. @param {() => Promise<any>} question */
    async function ask(question) {
        const back = Dialog.IsOpen("board");
        const answer = await page.keep(question);
        if (back) Dialog.Open("board");
        return answer;
    }

    /** @param {string} key @param {string} method @param {any} input @param {any} confirm @param {(value: any) => string} done */
    async function act(key, method, input, confirm, done) {
        if (state.busy || !(await ask(() => Dialog.ConfirmAsync(confirm)))) return;
        state.busy = key;
        changed.Fire();
        const { stale, value, error } = await call(method, input);
        if (!stale) state.busy = "";
        if (value) Toast.Info(done(value));
        else Toast.Show({ title: t("toast.failed"), description: error, variant: "error" });
        await load();
    }

    const app = {
        t, I18n, state, saveSettings, openTab, show,
        refresh: () => task.spawn(load),
        loadTasks: () => task.spawn(() => loadTasks()),
        moreTasks: () => task.spawn(() => loadTasks(state.tasks.next)),
        loadSetup: () => task.spawn(loadSetup),
        /** @param {string} which */
        showTasks: (which) => {
            if (which === state.tasks.state) return;
            state.tasks = noTasks(which);
            task.spawn(() => loadTasks());
        },
        /** @param {string} id */
        modelName: (id) => {
            const found = state.setup && state.setup.models.find((/** @type {any} */ item) => item.id === id);
            return found ? found.name : id;
        },
        /** @param {string} id */
        agentName: (id) => {
            if (id === "fleet-worker") return t("settings.agent.default");
            if (id === "fleet-reviewer") return t("settings.agent.default.review");
            const found = state.setup && state.setup.agents.find((/** @type {any} */ item) => item.id === id);
            return found ? found.name : id;
        },
        /** @param {number} at */
        ago: (at) => {
            const days = Math.floor((Date.now() - at) / 86_400_000);
            return I18n.RelativeDay(-days) || (days < 60 ? I18n.RelativeTime(-days, "day") : I18n.RelativeTime(-Math.floor(days / 30), "month"));
        },
        /** @param {string} url */
        openLink: (url) => System.OpenExternal(url),
        /** @param {string} session */
        openSession: (session) => {
            Dialog.Close();
            page.close();
            Tabs.Open({ sessionId: session });
        },
        /** @param {number} number */
        openIssue: (number) => {
            const worker = board.workerOf(state.workers || [], number);
            if (worker && worker.issueUrl) System.OpenExternal(worker.issueUrl);
        },
        /** @param {string} step @param {any} stage */
        setStage: (step, stage) => {
            const { settings } = state.setup;
            task.spawn(() => saveSettings({ ...settings, stages: { ...settings.stages, [step]: stage } }));
        },
        /** @param {string} step */
        pickModel: (step) => task.spawn(async () => {
            const { settings, models } = state.setup;
            const own = settings.stages[step];
            const later = step === "validating" || step === "ready";
            const none = { value: "-", label: t(later ? "settings.model.same" : "settings.model.default") };
            const current = board.splitModel(own.model).id;
            const picked = await ask(() => Dialog.SelectAsync({
                title: t("settings.model.pick", { step: t(`settings.${step}`) }),
                placeholder: t("settings.search"),
                value: current || none.value,
                options: [none, ...models.map((/** @type {any} */ item) => ({ value: item.id, label: item.name, group: item.provider }))],
            }));
            if (picked && picked !== (current || none.value)) app.setStage(step, { ...own, model: picked === none.value ? undefined : picked });
        }),
        /** @param {any} worker */
        review: (worker) => task.spawn(() => act(worker.id, "review", { id: worker.id }, {
            title: t("confirm.review.title", { number: worker.pr.number }), body: t("confirm.review.body"), confirmLabel: t("confirm.review.ok"),
        }, () => t("toast.review", { number: worker.pr.number }))),
        /** @param {any} worker */
        merge: (worker) => task.spawn(() => act(worker.id, "merge", { id: worker.id }, {
            title: t("confirm.merge.title", { number: worker.pr.number }), body: worker.title, confirmLabel: t("action.merge"),
        }, () => t("toast.merge", { number: worker.pr.number }))),
        /** @param {any} worker */
        stop: (worker) => task.spawn(() => act(worker.id, "stop", { id: worker.id }, {
            title: t("confirm.stop.title", { id: worker.id }), body: t("confirm.stop.body"), confirmLabel: t("action.stop"), destructive: true,
        }, () => t("toast.stop", { id: worker.id }))),
        /** @param {any} issue */
        start: (issue) => task.spawn(() => {
            const routed = Sessions.Routed();
            return act(`issue:${issue.number}`, "startIssue", { number: issue.number, ...(routed ? { session: routed.id } : {}) }, {
                title: t("confirm.start.title", { number: issue.number }),
                body: [issue.title, t("confirm.start.body"), issue.trusted ? "" : t("confirm.start.outsider", { author: issue.author })].filter(Boolean).join("\n\n"),
                confirmLabel: t("action.start"),
            }, (value) => t("toast.start", { id: value.id, number: issue.number }));
        }),
    };
    const content = views(app);
    const page = pages({ ctx, ui, task, changed: ctx.CreateSignal(), title: () => "Orchestrator", key: "orchestrator-page", toggleLabel: () => t("action.sidebar"), icon: "opencode-orchestrator:fleet", order: 2, openPage: () => openPage() });

    Server.OnEvent(`rpc.${RPC}.updated`).Connect(app.refresh);
    Server.Connected.Connect((up) => {
        if (up) app.refresh();
    });
    // The server writes its notices in the same language.
    I18n.Changed.Connect(app.refresh);

    named(() => ctx.AddPanel({
        id: "board",
        title: "Orchestrator",
        description: t("board.description"),
        icon: "opencode-orchestrator:fleet",
        wide: true,
        width: 720,
        onFocus: (props) => show(props.directory),
        render: (view, props) => {
            // A render only reads, so a changed folder is loaded right after it.
            if (props.directory !== state.directory) task.defer(() => show(props.directory));
            return view.Memo("board", `${props.directory}:${changed.Version()}`, () =>
                ui.col({ w: "full", h: "full", pad: 12, gap: 12, fill: "bg-base" }, content(view, props.directory)),
            );
        },
    }));

    ctx.AddDialog({
        id: "board",
        title: "Orchestrator",
        size: "x-large",
        render: (view) =>
            view.Memo("dialog", String(changed.Version()), () =>
                ui.col({ w: "full", h: "full" }, [
                    ui.dialogHeader({ title: "Orchestrator", closeLabel: t("action.close") }),
                    ui.col({ w: "full", grow: 1, minH: 0, px: 16, pb: 16, gap: 12 }, content(view, state.directory, true)),
                ]),
            ),
    });

    /** The project the board shows where no session says it. @param {string} [directory] */
    function showProject(directory) {
        task.spawn(async () => {
            await loadProjects();
            // A new session starts in a folder of no project. The board then shows the project it showed last.
            const known = [directory, state.directory].find((item) => state.projects.some((project) => project.directory === item));
            const next = known || (state.projects[0] && state.projects[0].directory) || directory;
            if (next) show(next);
        });
    }

    /** From a command: beside the open session, or in a dialog where there is none. */
    function openBoard() {
        if (page.isOpen()) return page.close();
        if (Sessions.Routed()) return Layout.TogglePanel("board");
        Dialog.Open("board");
        showProject();
    }

    /** From the sidebar: in the place of the page beside it, as Automations. @param {string} [directory] */
    function openPage(directory) {
        if (page.isOpen()) return page.close();
        if (!state.directory) waitBriefly();
        if (!page.open()) return openBoard();
        const routed = Sessions.Routed();
        showProject((routed && routed.directory) || directory);
    }

    ctx.AddSlot({
        id: "page",
        at: "window.overlay",
        render: (view, props) => page.render(view, props, `${state.directory}:${changed.Version()}`, () =>
            ui.col({ w: "full", grow: 1, minH: 0, px: 20, pb: 16, gap: 12 }, content(view, state.directory, true))),
    });

    // Tells a plugin that fills the sidebar how much is taken.
    ctx.GetService("Contracts").Register("sidebar.layout", { at: "sidebar.section", height: 21 });

    // Looks like the app's own entries above it: New session, Home, Search and Automations.
    ctx.AddSlot({
        id: "nav",
        at: "sidebar.section",
        order: -100,
        render: (view, props) => (
            page.seen(),
            view.Memo("nav", `${props.directory || ""}:${page.version()}`, () =>
                ui.row({
                    // The app leaves 10 points above plugins' sections, and 3 between its own entries.
                    mt: -7, w: "full", h: 28, px: 8, gap: 8, align: "center", radius: 6,
                    role: "button", label: "Orchestrator", hoverGroup: true, hover: "surface-hover", press: "surface-press",
                    ...(page.isOpen() ? { fill: "surface-press" } : {}),
                    onPress: view.Handler(() => openPage(props.directory)),
                }, [
                    page.ruler(view),
                    ui.icon("opencode-orchestrator:fleet", { size: 16, color: page.isOpen() ? "text-chrome" : "text-faint", hoverGroupColor: "text-chrome" }),
                    ui.text("Orchestrator", { color: page.isOpen() ? "text-chrome" : "text-faint", hoverGroupColor: "text-chrome", truncate: true, grow: 1 }),
                ]),
            )),
    });

    named(() => ctx.AddCommand({
        id: "open",
        title: t("command.board"),
        description: t("board.description"),
        run: () => openBoard(),
    }));
    // The app's own shortcut, which would move the sidebar without telling the page.
    named(() => ctx.AddCommand({
        id: "sidebar",
        title: t("action.sidebar"),
        bind: "mod+shift+b",
        follows: "sidebar",
        hidden: true,
        editable: true,
        enabled: page.watch,
        run: page.toggleSidebar,
    }));
    named(() => ctx.AddCommand({
        id: "tasks",
        title: t("command.tasks"),
        run: () => {
            openTab("tasks");
            if (page.isOpen()) return;
            if (!Sessions.Routed()) openBoard();
            else if (Layout.PanelState("board") !== "visible") Layout.OpenPanel("board");
        },
    }));
});
