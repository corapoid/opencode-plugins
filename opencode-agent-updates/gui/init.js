const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const { foot, widthOf, HEIGHT } = require("./foot.js");

const RPC = "opencode-agent-updates";
const PAGE = "agents";
const ICON = "opencode-agent-updates:update";
/** New versions are looked for this often, in seconds. */
const EVERY = 6 * 3600;
/** Agents with a logo in `icons`. The others get their first letter. */
const LOGOS = ["claude", "codex", "opencode", "copilot", "gemini", "cursor"];

module.exports = plugin.defineWindow((ctx) => {
    const Server = ctx.GetService("Server");
    const Dialog = ctx.GetService("Dialog");
    const Layout = ctx.GetService("Layout");
    const System = ctx.GetService("System");
    const Toast = ctx.GetService("Toast");
    const I18n = ctx.GetService("I18n");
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

    const state = {
        agents: /** @type {any[] | null} */ (null),
        at: 0,
        loading: false,
        failed: false,
        /** This window follows an update until it ends. */
        following: false,
    };

    const busy = (/** @type {any} */ agent) => agent.update === "waiting" || agent.update === "running";
    const outdated = () => (state.agents || []).filter((agent) => agent.newer && agent.command && !busy(agent));

    /** @param {string} method @param {any} input */
    async function call(method, input) {
        const send = () => Server.RpcAsync(RPC, method, input, { timeout: 120 });
        let answer = await send();
        // The server is still loading its plugins. Nothing has run then.
        for (let tries = 0; tries < 20 && !answer.ok && JSON.stringify(answer.json || "").includes("rpc.unavailable"); tries++) {
            await task.wait(0.5);
            answer = await send();
        }
        return answer.ok ? (answer.json || {}).output || answer.json : null;
    }

    /** @param {boolean} [fresh] */
    async function load(fresh) {
        if (state.loading) return;
        state.loading = true;
        changed.Fire();
        const answer = await call("list", { fresh: Boolean(fresh) });
        Object.assign(state, { loading: false, failed: !answer }, answer ? { agents: answer.agents, at: answer.at } : {});
        changed.Fire();
        if ((state.agents || []).some(busy)) follow();
    }

    /** Asks until every update has ended, and tells of each. */
    function follow() {
        if (state.following) return;
        state.following = true;
        task.spawn(async () => {
            for (let silent = 0; silent < 30 && (state.agents || []).some(busy); ) {
                await task.wait(2);
                const before = state.agents || [];
                const answer = await call("list", {});
                silent = answer ? 0 : silent + 1;
                if (!answer) continue;
                Object.assign(state, { agents: answer.agents, at: answer.at });
                for (const agent of answer.agents) {
                    const old = before.find((item) => item.id === agent.id);
                    if (old && busy(old) && !busy(agent)) tell(agent);
                }
                changed.Fire();
            }
            state.following = false;
        });
    }

    /** @param {any} agent */
    function tell(agent) {
        const { name, version, update } = agent;
        if (update === "failed") return void Toast.Show({ title: t("toast.failed", { name }), description: t("toast.failed.where"), variant: "error" });
        const toast = Toast.Show({ title: t(update === "done" ? "toast.done" : "toast.same", { name, version: version || "?" }), duration: 3 });
        // The app stops a toast's own clock while the window is in the background.
        task.delay(3, () => toast.Dismiss());
    }

    /** @param {any[]} agents */
    async function update(agents) {
        const one = agents.length === 1 ? agents[0] : null;
        const yes = await Dialog.ConfirmAsync({
            title: one ? t("confirm.one", { name: one.name, version: one.latest || t("version.newest") }) : t("confirm.many", { count: agents.length }),
            body: `${t("confirm.body")}\n${agents.map((agent) => agent.command).join("\n")}\n\n${t("confirm.after")}`,
            confirmLabel: t("action.update"),
        });
        if (!yes) return;
        const answer = await call("update", { ids: agents.map((agent) => agent.id) });
        if (!answer) return void Toast.Show({ title: t("load.failed"), variant: "error" });
        for (const agent of state.agents || []) if (answer.started.includes(agent.id)) agent.update = "waiting";
        changed.Fire();
        follow();
    }

    /** @param {any} agent */
    function describe(agent) {
        const version = agent.newer ? t("version.newer", { version: agent.version, latest: agent.latest }) : agent.version || t("version.unknown");
        return [version, t(`via.${agent.via}`), agent.problem ? t(`problem.${agent.problem}`) : ""].filter(Boolean).join(" · ");
    }

    /** @param {any} agent */
    const logo = (agent) =>
        ui.box({ w: 32, h: 32, radius: 8, center: true, fill: "surface-2" }, [
            LOGOS.includes(agent.id) ? ui.icon(agent.id, { size: 18, color: "text-strong" }) : ui.text(agent.name.slice(0, 1), { size: 14, weight: "medium", color: "text-strong" }),
        ]);

    /** @param {any} view @param {any} agent */
    function control(view, agent) {
        if (busy(agent)) return ui.row({ gap: 8, align: "center" }, [ui.loader({ size: 14 }), ui.text(t(`update.${agent.update}`), { color: "text-weak" })]);
        // Where the newest version is unknown, its own updater finds out.
        if (agent.command && (agent.newer || (!agent.latest && agent.via === "own"))) {
            return ui.button({ text: t(agent.newer ? "action.update" : "action.try"), size: "small", variant: agent.newer ? "primary" : "neutral", label: t("action.update.label", { name: agent.name }), onPress: view.Handler(() => update([agent])) });
        }
        if (agent.version && agent.latest && !agent.newer) return ui.badge({ text: t("state.current"), variant: "success" });
        return ui.box({});
    }

    /** @param {any} view */
    function content(view) {
        const { agents, failed } = state;
        const retry = () => ui.button({ text: t("action.retry"), size: "small", variant: "neutral", onPress: view.Handler(() => load(true)) });
        if (!agents) return failed ? ui.col({ gap: 8, align: "start" }, [ui.text(t("load.failed"), { color: "text-weak" }), retry()]) : ui.row({ gap: 8, align: "center" }, [ui.loader({ size: 14 }), ui.text(t("loading"), { color: "text-weak" })]);
        if (!agents.length) return ui.text(t("none"), { color: "text-weak", wrap: true });
        const errors = agents.filter((agent) => agent.update === "failed");
        return ui.col({ w: "full", gap: 16 }, [
            ui.settingsList({}, agents.map((agent) => ui.row({ key: agent.id, w: "full", gap: 12, align: "center" }, [logo(agent), ui.box({ grow: 1, minW: 0 }, [ui.settingsRow({ id: agent.id, title: agent.name, description: describe(agent) }, control(view, agent))])]))),
            ...errors.map((agent) => ui.col({ key: `error-${agent.id}`, w: "full", gap: 6 }, [
                ui.text(t("error.title", { name: agent.name, command: agent.command || "" }), { color: "status-danger", wrap: true }),
                ui.text(agent.output || t("error.silent"), { mono: true, size: 12, color: "text-weak", wrap: true, selectable: true }),
            ])),
            ui.text(failed ? t("load.stale") : t("checked", { time: I18n.Date(state.at, "monthDayTime") }), { size: 12, color: "text-weaker" }),
        ]);
    }

    named(() => ctx.AddSettingsPage({
        id: PAGE,
        title: t("page.title"),
        description: t("page.description"),
        icon: ICON,
        entries: [{ id: PAGE, title: t("page.title"), description: t("page.description"), keywords: "claude codex copilot goose gemini update version wersja aktualizacja" }],
        render: (view) => view.Memo("agents", String(changed.Version()), () => content(view)),
        renderActions: (view) => {
            changed.Version();
            const many = outdated();
            return ui.row({ gap: 8, align: "center" }, [
                many.length > 1 ? ui.button({ text: t("action.all", { count: many.length }), size: "small", variant: "primary", onPress: view.Handler(() => update(many)) }) : null,
                ui.button({ text: t("action.check"), size: "small", variant: "neutral", loading: state.loading, onPress: view.Handler(() => load(true)) }),
            ].filter(Boolean));
        },
    }));

    /** What the button says, only while there is something to do. */
    function button() {
        const count = outdated().length;
        const running = (state.agents || []).some(busy);
        return count || running ? { label: running ? t("item.running") : t("item.count", { count }), icon: ICON, busy: running, count } : null;
    }

    const open = () => Layout.OpenSettings(PAGE);

    foot({
        ctx, ui, task, changed, id: RPC, order: 20,
        width: () => {
            const item = button();
            return item ? widthOf({ size: 16, count: item.count }) : 0;
        },
        version: () => JSON.stringify(button()),
        draw: (view) => {
            const item = /** @type {any} */ (button());
            const color = "text-interactive";
            return ui.row({
                key: "agent-updates", w: "full", h: HEIGHT, gap: 5, center: true, radius: 6, role: "button", label: item.label, help: item.label,
                hover: "surface-hover", press: "surface-press", onPress: view.Handler(open),
            }, [
                item.busy ? ui.loader({ size: 14 }) : ui.icon(ICON, { size: 16, color }),
                item.count && !item.busy ? ui.text(String(item.count), { size: 12, weight: "medium", color }) : null,
            ].filter(Boolean));
        },
    });

    named(() => ctx.AddCommand({
        id: "open",
        title: t("command.open"),
        description: t("page.description"),
        run: () => Layout.OpenSettings(PAGE),
    }));

    Server.Connected.Connect((up) => {
        if (up) task.spawn(() => load());
    });
    task.spawn(async () => {
        while (true) {
            await load();
            await task.wait(EVERY);
        }
    });
});
