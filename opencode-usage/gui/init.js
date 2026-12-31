const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const { tightest, toneOf, sourceOf, consoleUsage, planName } = require("./meters.js");

const RPC = "opencode-usage";
const ANCHOR = "usage-ring";
/** The open chat's limits are read again this often, in seconds. */
const EVERY = 180;

module.exports = plugin.defineWindow((ctx) => {
    const Server = ctx.GetService("Server");
    const Sessions = ctx.GetService("Sessions");
    const Composer = ctx.GetService("Composer");
    const Popover = ctx.GetService("Popover");
    const Dialog = ctx.GetService("Dialog");
    const Layout = ctx.GetService("Layout");
    const System = ctx.GetService("System");
    const App = ctx.GetService("App");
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
        sources: /** @type {any[] | null} */ (null),
        failed: false,
        usage: /** @type {Record<string, any>} */ ({}),
        loading: /** @type {Record<string, boolean>} */ ({}),
        /** The provider whose limits were asked for last because the chat uses it. */
        shown: "",
    };

    /** @param {string} method @param {any} input */
    async function call(method, input) {
        let answer = await Server.RpcAsync(RPC, method, input);
        // The server is still loading its plugins. Nothing has run then.
        for (let tries = 0; tries < 20 && !answer.ok && JSON.stringify(answer.json || "").includes("rpc.unavailable"); tries++) {
            await task.wait(0.5);
            answer = await Server.RpcAsync(RPC, method, input);
        }
        return answer.ok ? (answer.json || {}).output || answer.json : null;
    }

    async function loadSources() {
        const answer = await call("sources", {});
        state.failed = !answer;
        if (answer) state.sources = answer.sources;
        changed.Fire();
    }

    /** @param {any} source @param {boolean} [fresh] */
    async function load(source, fresh) {
        if (state.loading[source.id]) return;
        state.loading[source.id] = true;
        changed.Fire();
        const answer = source.console
            ? { usage: consoleUsage(await Server.RequestAsync("GET", `/api/experimental/usage/limits${folder()}`, null, { timeout: 15 }), System.Now()) }
            : await call("usage", { id: source.id, fresh: Boolean(fresh) });
        const usage = answer ? answer.usage : { meters: [], problem: "failed", at: System.Now() };
        const before = state.usage[source.id];
        // Numbers a few minutes old say more than a hiccup does.
        const passing = ["busy", "offline", "failed"].includes(usage.problem);
        state.usage[source.id] = passing && before && before.meters.length ? { ...before, stale: usage.problem } : usage;
        delete state.loading[source.id];
        changed.Fire();
    }

    const folder = () => {
        const directory = Composer.Active() ? Composer.Directory() : "";
        return directory ? `?location%5Bdirectory%5D=${Server.EncodeUri(directory)}` : "";
    };

    async function loadAll(/** @type {boolean} */ fresh) {
        await loadSources();
        await Promise.all((state.sources || []).map((source) => load(source, fresh)));
    }

    /** The limits behind the chat's model. @param {boolean} [fresh] @param {string} [provider] */
    async function loadCurrent(fresh, provider = (Composer.Model() || {}).providerId) {
        if (!provider) return;
        state.shown = provider;
        if (!state.sources || !sourceOf(state.sources, provider)) await loadSources();
        const source = sourceOf(state.sources || [], provider);
        if (source) await load(source, fresh);
    }

    /** @param {any} meter */
    function nameOf(meter) {
        if (meter.kind === "model_week") return t("meter.model_week", { name: meter.name });
        return meter.name ? `${t(`meter.${meter.kind}`)} · ${meter.name}` : t(`meter.${meter.kind}`);
    }

    /** @param {number} percent */
    const percentText = (percent) => `${I18n.Number(percent > 0 && percent < 1 ? 1 : Math.round(percent))}%`;

    /** @param {number} ms */
    function resetText(ms) {
        const day = (/** @type {number} */ at) => I18n.Date(at, "monthDayYear");
        if (ms <= System.Now()) return "";
        return t("resets", { time: I18n.Date(ms, day(ms) === day(System.Now()) ? "time" : "monthDayTime") });
    }

    /** @param {any} meter */
    function amount(meter) {
        if (meter.used === undefined) return "";
        const format = (/** @type {number} */ value) => (meter.unit === "usd" ? I18n.Number(value, { style: "currency", localePattern: true }) : I18n.Number(value, { maxFraction: 0 }));
        return meter.limit === undefined ? t("used", { used: format(meter.used) }) : t("used.of", { used: format(meter.used), limit: format(meter.limit) });
    }

    /** @param {any} meter */
    function meterRow(meter) {
        const side = [amount(meter), meter.resetsAt ? resetText(meter.resetsAt) : ""].filter(Boolean).join(" · ");
        const known = meter.percent !== undefined;
        return ui.col({ w: "full", gap: 6 }, [
            ui.row({ w: "full", gap: 8, align: "center" }, [
                ui.text(nameOf(meter), { truncate: true, grow: 1 }),
                side ? ui.text(side, { size: 12, color: "text-weak", noWrap: true, tabular: true }) : null,
                known ? ui.text(percentText(meter.percent), { weight: "medium", noWrap: true, tabular: true }) : null,
            ].filter(Boolean)),
            known ? ui.progressBar({ value: meter.percent, height: 4, tone: toneOf(meter.percent), label: `${nameOf(meter)}: ${percentText(meter.percent)}` }) : null,
        ].filter(Boolean));
    }

    /** What stands under a provider's name. @param {any} source */
    function body(source) {
        const usage = state.usage[source.id];
        if (!usage) return [ui.row({ gap: 8, align: "center" }, [ui.loader({ size: 14 }), ui.text(t("loading"), { color: "text-weak" })])];
        const problem = usage.problem || usage.stale;
        return [
            ...usage.meters.map(meterRow),
            problem ? ui.text(t(usage.stale ? "stale" : `problem.${problem}`), { size: 12, color: ["unsupported", "no_limits", "console"].includes(problem) ? "text-weak" : "status-warning", wrap: true, selectable: true }) : null,
        ].filter(Boolean);
    }

    // The chat's model: a ring in the composer's toolbar.
    ctx.AddSlot({
        id: "ring",
        at: "composer.toolbar",
        render: (view) => {
            const model = Composer.Model();
            if (!model) return null;
            // A render only reads, so another model's limits are loaded right after it.
            if (model.providerId !== state.shown) task.defer(() => task.spawn(() => loadCurrent(false, model.providerId)));
            return view.Memo("ring", `${model.providerId}/${model.modelId}:${changed.Version()}`, () => {
                const source = sourceOf(state.sources || [], model.providerId);
                const usage = source && state.usage[source.id];
                const top = usage && tightest(usage.meters, model.name);
                const tone = top ? toneOf(top.percent) : "accent";
                const text = top ? `${nameOf(top)}: ${percentText(top.percent)}` : t("title");
                // The app gives a slot's outermost element a key of its own, and the popover needs this one to open beside.
                return ui.row({}, [ui.row({
                    key: ANCHOR, w: 28, h: 28, center: true, radius: 6, role: "button", hover: "surface-hover", press: "surface-press", opacity: top ? 1 : 0.6,
                    label: text, help: text, onPress: view.Handler(toggle),
                }, [ui.progressCircle({ percentage: top ? top.percent : 0, size: 16, strokeWidth: 2, progress: tone === "accent" ? "accent" : `status-${tone}` })])]);
            });
        },
    });

    function toggle() {
        if (!Popover.IsOpen("limits")) task.spawn(() => loadCurrent(true));
        Popover.Toggle({ id: "limits", anchorKey: ANCHOR, side: "top", align: "start", gap: 6 });
    }

    named(() => ctx.AddPopover({
        id: "limits",
        title: t("title"),
        width: 380,
        render: (view) =>
            view.Memo("limits", `${changed.Version()}:${(Composer.Model() || {}).providerId}`, () => {
                const model = Composer.Model();
                const source = model && sourceOf(state.sources || [], model.providerId);
                const plan = source && (state.usage[source.id] || {}).plan;
                // The popover is as wide as its content, so the content says how wide.
                return ui.col({ w: 380, fill: "surface-1", border: "border-weak", borderWidth: 1, radius: 10, shadow: "floating" }, [
                    ui.col({ w: "full", px: 14, pt: 12, pb: 14, gap: 12 }, [
                        ui.text([source ? source.name : t("title"), plan ? planName(plan) : ""].filter(Boolean).join(" · "), { color: "text-weak", truncate: true }),
                        ...(source ? body(source) : [ui.text(t(state.failed ? "problem.failed" : "loading"), { color: "text-weak" })]),
                    ]),
                    ui.divider(),
                    ui.col({ w: "full", pad: 6 }, [
                        ui.row({ key: "usage-all", w: "full", h: 32, px: 8, gap: 8, align: "center", radius: 6, role: "link", label: t("all"), hover: "surface-hover", press: "surface-press", onPress: view.Handler(openAll) }, [
                            ui.text(t("all"), { grow: 1 }),
                            ui.icon("arrow-right", { size: 16, color: "icon-base" }),
                        ]),
                    ]),
                ]);
            }),
    }));

    /** Every provider. @param {any} view @param {number} [width] */
    function everything(view, width) {
        const sources = state.sources || [];
        const busy = sources.some((source) => state.loading[source.id]);
        const seen = sources.map((source) => (state.usage[source.id] || {}).at || 0);
        const oldest = seen.length && !seen.includes(0) ? Math.min(...seen) : 0;
        const card = (/** @type {any} */ source) => {
            const { plan } = state.usage[source.id] || {};
            return ui.col({ key: source.id, w: "full", pad: 14, gap: 12, radius: 10, fill: "surface-1", border: "border-weak", borderWidth: 1 }, [
                ui.row({ w: "full", gap: 8, align: "center" }, [
                    ui.text(source.name, { weight: "medium", truncate: true, grow: 1 }),
                    plan ? ui.badge({ text: planName(plan) }) : null,
                ].filter(Boolean)),
                ...body(source),
            ]);
        };
        const cols = (width || 0) > 720 ? 2 : 1;
        const columns = Array.from({ length: cols }, (_, at) => sources.filter((_, index) => index % cols === at));
        return [
            ui.row({ w: "full", h: 28, gap: 8, align: "center" }, [
                ui.text(oldest ? t("updated", { time: I18n.Date(oldest, "time") }) : t(state.failed ? "problem.failed" : "loading"), { size: 12, color: "text-weak", grow: 1 }),
                ui.button({ text: t("refresh"), size: "small", variant: "neutral", loading: busy, onPress: view.Handler(() => task.spawn(() => loadAll(true))) }),
            ]),
            ui.row({ w: "full", grow: 1, minH: 0, scrollY: true, gap: 12, align: "start" }, columns.map((column, at) => ui.col({ key: `column-${at}`, grow: 1, w: 0, gap: 12, pb: 12 }, column.map(card)))),
        ];
    }

    named(() => ctx.AddPanel({
        id: "usage",
        title: t("tab"),
        description: t("tab.description"),
        icon: "opencode-usage:usage",
        onFocus: () => task.spawn(() => loadAll(false)),
        render: (view, props) =>
            view.Memo("panel", `${changed.Version()}:${props.width > 720}`, () => ui.col({ w: "full", h: "full", pad: 12, gap: 12, fill: "bg-base" }, everything(view, props.width))),
    }));

    // A chat that hasn't started has no side panel to put a tab into.
    named(() => ctx.AddDialog({
        id: "usage",
        title: t("tab"),
        size: "x-large",
        render: (view) =>
            view.Memo("dialog", String(changed.Version()), () =>
                ui.col({ w: "full", h: "full" }, [
                    ui.dialogHeader({ title: t("tab"), closeLabel: t("close") }),
                    ui.col({ w: "full", grow: 1, minH: 0, px: 16, pb: 16, gap: 12 }, everything(view, 880)),
                ]),
            ),
    }));

    function openAll() {
        Popover.Close();
        if (Sessions.Routed()) Layout.OpenPanel("usage");
        else Dialog.Open("usage");
        task.spawn(() => loadAll(false));
    }

    named(() => ctx.AddCommand({ id: "open", title: t("command"), keywords: "usage quota limit subscription zużycie limity subskrypcja", run: openAll }));

    const refresh = () => task.spawn(() => loadCurrent());
    Server.Connected.Connect((up) => {
        if (up) refresh();
    });
    let visible = true;
    App.VisibilityChanged.Connect((now) => {
        visible = now;
        if (visible) refresh();
    });
    // A finished answer has used something up.
    Server.OnEvent("session.idle").Connect(refresh);
    I18n.Changed.Connect(() => changed.Fire());
    task.spawn(async () => {
        for (;;) {
            await task.wait(EVERY);
            if (visible) await loadCurrent();
        }
    });
});
