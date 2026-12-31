const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const pages = require("./page.js");
const { colorOf, signOf, entriesOf, matcher } = require("./model.js");

const RPC = "opencode-plugins";
const DETAILS = "details";
/** How many of a kind are listed at first. */
const FEW = 8;
/** A plugin just added may take this long to start, in milliseconds. */
const STARTING = 60_000;
/** How long after the start new versions are looked for, and then how often, in seconds. */
const CHECKS = { first: 15, next: 6 * 3600 };

module.exports = plugin.defineWindow((ctx) => {
    const Server = ctx.GetService("Server");
    const Sessions = ctx.GetService("Sessions");
    const Layout = ctx.GetService("Layout");
    const Dialog = ctx.GetService("Dialog");
    const Toast = ctx.GetService("Toast");
    const System = ctx.GetService("System");
    const Images = ctx.GetService("Images");
    const Menu = ctx.GetService("Menu");
    const Plugins = ctx.GetService("Plugins");
    const I18n = ctx.GetService("I18n");
    const App = ctx.GetService("App");
    const Commands = ctx.GetService("Commands");
    const Composer = ctx.GetService("Composer");
    const Contracts = ctx.GetService("Contracts");
    /** The new versions the user was told of. */
    const told = ctx.GetService("Store").Value("told", /** @type {string[]} */ ([]));
    const changed = ctx.CreateSignal();
    const search = ctx.CreateEditor();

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
    /** @param {string} key @param {number} count */
    const count = (key, count) => t(`${key}.${I18n.Plural(count)}`, { count });

    const state = {
        filter: "all",
        /** Everything the user has, once read. @type {ReturnType<typeof entriesOf> | null} */
        entries: null,
        folder: "",
        file: "",
        failed: "",
        /** Loading for long enough to say so. */
        slow: false,
        /** What is being changed, by its key. @type {Record<string, boolean>} */
        busy: {},
        /** Sections listed in full. @type {Record<string, boolean>} */
        whole: {},
        builtin: false,
        added: 0,
        details: "",
    };

    /** Plugins and skills may belong to a project, so what is listed goes by the open one. */
    const folder = () => (Sessions.Routed() || {}).directory;

    /** The answer of the server part, or why it refused. @param {string} method @param {any} [input] */
    async function call(method, input = {}) {
        const send = () => Server.RpcAsync(RPC, method, input, { timeout: 300 });
        let answer = await send();
        // The server is still loading its plugins, or loads them again after a change. Nothing has run then.
        for (let tries = 0; tries < 30 && !answer.ok && JSON.stringify(answer.json || "").includes("rpc.unavailable"); tries++) {
            await task.wait(0.5);
            answer = await send();
        }
        const json = answer.json || {};
        if (answer.ok) return { value: json.output || json, error: "" };
        const { code, detail } = json.data || {};
        return { value: null, error: code && I18n.Has(`error.${code}`) ? t(`error.${code}`, { detail: detail || "" }) : t("error.silent") };
    }

    let turn = 0;
    async function load() {
        const mine = ++turn;
        let waits = true;
        // Most is there at once, and a mark for that would only flash.
        task.delay(0.4, () => {
            if (mine !== turn || !waits) return;
            state.slow = true;
            changed.Fire();
        });
        const directory = folder();
        const at = directory ? `?location%5Bdirectory%5D=${Server.EncodeUri(directory)}` : "";
        const [known, ...answers] = await Promise.all([call("list"), ...["plugin", "mcp", "skill"].map((name) => Server.RequestAsync("GET", `/api/${name}${at}`, null, { timeout: 30 }))]);
        if (mine !== turn) return;
        waits = state.slow = false;
        const [running, servers, skills] = answers.map((answer) => (answer.ok && answer.json && Array.isArray(answer.json.data) ? answer.json.data : null));
        state.failed = known.error || (running && servers && skills ? "" : t("error.silent"));
        if (known.value) {
            state.entries = entriesOf(known.value, running || [], servers || [], skills || [], I18n.Locale().id);
            state.folder = known.value.skillsFolder.replace(/\/skills$/, "");
            state.file = known.value.file;
        }
        changed.Fire();
    }

    /** One change brings several events. */
    let waiting = false;
    function soon() {
        if (waiting || !(page.isOpen() || Dialog.IsOpen("page") || Dialog.IsOpen(DETAILS))) return;
        waiting = true;
        task.delay(0.4, () => {
            waiting = false;
            task.spawn(load);
        });
    }
    // Plugins bring their titles in several languages.
    I18n.Changed.Connect(() => void (state.entries && task.spawn(load)));
    for (const event of ["plugin.", "skill.", "mcp.", "config."]) Server.OnEvent(event).Connect(soon);

    const page = pages({ ctx, ui, task, changed, title: () => t("page.title"), key: "plugins-page", toggleLabel: () => t("action.sidebar"), icon: "opencode-plugins:puzzle", order: 3, openPage: () => openPage(), badge: () => outdated().length, bare: true });

    /** @param {any} item @param {() => Promise<{ error: string }>} change */
    async function during(item, change) {
        if (state.busy[item.key]) return "";
        state.busy[item.key] = true;
        changed.Fire();
        const { error } = await change();
        if (error) Toast.Error(error);
        await load();
        delete state.busy[item.key];
        changed.Fire();
        return error;
    }

    /** @param {any} item @param {boolean} on */
    const toggle = async (item, on) => {
        // Only the project's own file can do it, and that one may be in its repository.
        const file = item.kind === "plugin" && (item.files.findLast(() => true) || {});
        if (file && file.shared && !(await page.keep(() => Dialog.ConfirmAsync({ title: t(on ? "shared.on" : "shared.off", { name: item.title }), body: t("shared.body", { file: file.path }), confirmLabel: t(on ? "action.enable" : "action.disable"), cancelLabel: t("action.cancel") })))) return changed.Fire();
        return during(item, () => turnTo(item, on));
    };

    /** @param {any} item @param {boolean} on */
    async function turnTo(item, on) {
        if (item.kind === "connector" && !item.own) {
            // Not in the user's configuration, so it lasts until OpenCode is closed.
            const directory = folder();
            const answer = await Server.RequestAsync("POST", `/api/experimental/mcp/${Server.EncodeUri(item.id)}/${on ? "connect" : "disconnect"}${directory ? `?location%5Bdirectory%5D=${Server.EncodeUri(directory)}` : ""}`);
            return { error: answer.ok ? "" : t("error.silent") };
        }
        if (on && item.kind === "plugin") state.added = System.Now();
        return call("toggle", { kind: item.kind, id: item.id, target: item.target, on });
    }

    const outdated = () => (state.entries ? state.entries.plugins.filter((item) => item.outdated) : []);

    /** @param {any} item */
    async function update(item) {
        await during(item, async () => {
            // OpenCode updates packages only. What came from a folder of a repository is got from there again.
            const error = item.latest ? (await call("update", { target: item.target })).error : (await Plugins.UpdateAsync([item.target])) ? "" : t("error.update");
            if (!error) {
                state.added = System.Now();
                Toast.Info(t("updated", { name: item.title }));
            }
            return { error };
        });
    }

    /** This plugin is the last one, as its update ends what it does here. */
    async function updateAll() {
        for (const item of outdated().sort((a, b) => Number(a.id === RPC) - Number(b.id === RPC))) if (!state.busy[item.key]) await update(item);
    }

    /** Tells once of each new version. */
    async function propose() {
        await call("check", { force: false });
        await load();
        const items = outdated();
        const names = items.map((item) => `${item.target}@${item.latest || item.version}`);
        const isNew = names.some((name) => !told.Get().includes(name));
        told.Set(names);
        if (!isNew || page.isOpen()) return;
        const [first] = items;
        Toast.Show({
            title: items.length > 1 ? count("updates", items.length) : t("update.one", { name: first.title }),
            description: items.length > 1 ? items.map((item) => item.title).join(", ") : first.latest ? t("update.versions", { from: first.version, to: first.latest }) : undefined,
            icon: "opencode-plugins:puzzle", duration: 20,
            actions: [
                { label: t(items.length > 1 ? "action.updateAll" : "action.update"), run: () => task.spawn(updateAll) },
                { label: t("action.look"), variant: "secondary", run: () => !page.isOpen() && openPage() },
            ],
        });
    }

    async function check() {
        changed.Fire();
        const [{ value, error }] = await Promise.all([call("check", { force: true }), Plugins.CheckUpdatesAsync()]);
        await load();
        const found = outdated().length;
        const silent = value ? value.unreachable.map((/** @type {string} */ url) => url.replace(/^\w+:\/\/(git@)?|\.git$/g, "")).join(", ") : "";
        if (error || silent) Toast.Error(error || t("updates.unreachable", { names: silent }));
        if (found || !(error || silent)) Toast.Info(found ? count("updates", found) : t("updates.none"));
    }

    /** @param {any} item */
    async function remove(item) {
        const isFolder = item.kind === "skill" || item.type === "local";
        const yes = await page.keep(() => Dialog.ConfirmAsync({ title: t("remove.title", { name: item.title }), body: isFolder ? t("remove.folder") : t("remove.package", { file: item.files.map((/** @type {any} */ file) => file.path).join(", ") }), confirmLabel: t("action.remove"), cancelLabel: t("action.cancel"), destructive: true }));
        if (!yes) return;
        const error = await during(item, () => call("remove", { kind: item.kind, id: item.id, target: item.target }));
        if (!error) Toast.Info(t("removed", { name: item.title }));
    }

    /** @param {any} item */
    function open(item) {
        state.details = item.key;
        changed.Fire();
        void page.keep(() => new Promise((resolve) => {
            closed = () => resolve(undefined);
            Dialog.Open(DETAILS);
        }));
    }
    let closed = () => {};

    const line = () => ui.box({ w: "full", h: 1, fill: "border-weak" });

    /** Pictures made of the plugins' own icons. @type {Record<string, any>} */
    const pictures = {};
    /** @param {any} item @param {number} size */
    function tile(item, size) {
        const hex = colorOf(item.id || item.title);
        const glyph = Math.round(size * 0.55);
        const image = item.icon ? (pictures[`${item.key}:${item.icon.length}`] ??= Images.FromSvg(item.icon.replaceAll("currentColor", hex))) : null;
        const sign = item.kind === "connector" ? signOf(item.id, item.type) : item.kind === "skill" ? "sparkles" : "puzzle";
        return ui.box({ w: size, h: size, radius: 8, center: true, fill: "surface-3", border: "border-weak" }, [
            image ? ui.image({ image, w: glyph, h: glyph, fit: "contain" }) : ui.icon(`opencode-plugins:${sign}`, { size: glyph, color: item.kind === "connector" ? "text-strong" : ui.hex(hex) }),
        ]);
    }

    /** What is worth telling beside a name. @param {any} item @returns {{ text: string, color: any } | null} */
    function mark(item) {
        if (item.kind === "plugin" && item.status === "absent") return System.Now() - state.added < STARTING ? { text: t("status.starting"), color: "text-weak" } : { text: t("status.absent"), color: "status-warning" };
        if (item.status === "failed") return { text: t("status.failed"), color: "status-danger" };
        if (item.updating) return { text: t("status.updating"), color: "text-weak" };
        if (item.status === "needs_auth" || item.status === "needs_client_registration") return { text: t("status.auth"), color: "status-warning" };
        if (item.status === "pending") return { text: t("status.starting"), color: "text-weak" };
        return null;
    }

    /** @param {any} item */
    function about(item) {
        if (item.status === "failed" && item.error) return item.error.trim().split("\n")[0].slice(0, 300);
        if (item.kind === "connector") return [t("kind.connector"), item.target].filter(Boolean).join(" · ");
        return item.description || (item.author ? t("by", { name: item.author }) : item.type === "package" ? item.target : "") || t(`kind.${item.kind}`);
    }

    /** @param {any} view @param {any} item */
    function row(view, item) {
        const isOwn = item.id === RPC;
        const told = mark(item);
        const isBusy = state.busy[item.key];
        return ui.row({ key: item.key, w: "full", h: 60, px: 10, gap: 12, radius: 10, align: "center", hoverGroup: true, hover: "surface-hover", role: "button", label: item.title, onPress: view.Handler(() => open(item)) }, [
            ui.box({ opacity: item.on ? 1 : 0.5 }, [tile(item, 36)]),
            ui.col({ grow: 1, minW: 0, gap: 2, opacity: item.on ? 1 : 0.6 }, [
                ui.row({ w: "full", gap: 8, align: "center" }, [
                    ui.text(item.title, { weight: "medium", color: "text-strong", truncate: true }),
                    item.version ? ui.text(item.latest ? t("update.versions", { from: item.version, to: item.latest }) : item.version, { size: 12, color: "text-weaker", noWrap: true }) : null,
                    told ? ui.text(told.text, { size: 12, color: told.color, noWrap: true }) : null,
                ].filter(Boolean)),
                ui.text(about(item), { size: 12, color: "text-weak", truncate: true }),
            ]),
            item.outdated && !isBusy ? ui.button({ text: t("action.update"), size: "small", variant: "neutral", onPress: view.Handler(() => task.spawn(() => update(item))) }) : null,
            isBusy ? ui.loader({ size: 14 }) : null,
            isOwn || item.type === "sdk" ? null : ui.switch({ checked: item.on, disabled: Boolean(isBusy), label: t(item.on ? "action.off" : "action.on", { name: item.title }), onChange: view.Handler(() => task.spawn(() => toggle(item, !item.on))) }),
            ui.box({ key: `more-${item.key}`, w: 26, h: 26, radius: 6, center: true, role: "button", label: t("action.more"), help: t("action.more"), hover: "surface-press", menuTrigger: true, onPress: view.Handler(() => task.spawn(() => menu(item))) }, [ui.icon("outline-dots", { size: 16, color: "icon-weak" })]),
        ].filter(Boolean));
    }

    /** @param {any} item */
    async function menu(item) {
        const isLocal = Server.IsLocal() && item.target.startsWith("/");
        const picked = await Menu.OpenAsync({
            anchorKey: `more-${item.key}`, align: "end", minWidth: 180,
            items: [
                { id: "open", title: t("action.details"), icon: "help" },
                ...(item.outdated ? [{ id: "update", title: t("action.update"), icon: "refresh" }] : []),
                ...(isLocal ? [{ id: "reveal", title: t("action.reveal"), icon: "folder" }] : []),
                ...(item.homepage ? [{ id: "home", title: t("action.home"), icon: "square-arrow-top-right" }] : []),
                ...(item.removable && item.id !== RPC ? [{ kind: /** @type {const} */ ("separator") }, { id: "remove", title: t("action.remove"), icon: "trash" }] : []),
            ],
        });
        if (picked === "open") open(item);
        if (picked === "update") await update(item);
        if (picked === "reveal") System.Reveal(item.target);
        if (picked === "home") System.OpenExternal(item.homepage);
        if (picked === "remove") await remove(item);
    }

    async function addMenu() {
        const picked = await Menu.OpenAsync({
            anchorKey: "plugins-add", align: "end", minWidth: 230,
            items: [
                { id: "link", title: t("add.link"), icon: "link" },
                // The file is read by the server, so it has to be on the same computer.
                ...(Server.IsLocal() ? [{ id: "file", title: t("add.file"), icon: "cloud-upload" }, { id: "folder", title: t("add.folder"), icon: "folder" }] : []),
            ],
        });
        if (picked === "link") adding.open();
        if (picked === "file") await adding.pickFile();
        if (picked === "folder") await adding.pickFolder();
    }

    async function pageMenu() {
        const picked = await Menu.OpenAsync({
            anchorKey: "plugins-more", align: "end", minWidth: 220,
            items: [
                { id: "check", title: t("action.check"), icon: "refresh" },
                ...(Server.IsLocal() ? [{ kind: /** @type {const} */ ("separator") }, { id: "folder", title: t("action.folder"), icon: "folder" }, { id: "file", title: t("action.file"), icon: "file-document" }] : []),
            ],
        });
        if (picked === "check") await check();
        if (picked === "folder") System.Reveal(`${state.folder}/plugins`);
        if (picked === "file") System.Reveal(state.file);
    }

    const adding = require("./add.js")({ ctx, ui, t, named, count, changed, call, tile, line, keep: page.keep, onAdded: (/** @type {any} */ found) => {
        state.added = System.Now();
        // It is to be seen, whatever was looked for.
        search.SetText("");
        state.filter = "all";
        if (found.kind === "skills") state.whole.skills = true;
        task.spawn(load);
        // Tells once it has not started.
        task.delay(STARTING / 1000 + 1, () => changed.Fire());
    } });

    /** @param {any[]} items @param {(item: any) => any} draw */
    const pairs = (items, draw) =>
        ui.col({ w: "full", gap: 2, role: "list" }, Array.from({ length: Math.ceil(items.length / 2) }, (_, at) =>
            ui.row({ w: "full", gap: 12 }, [0, 1].map((side) => ui.box({ grow: 1, w: 0, minW: 0 }, items[at * 2 + side] ? [draw(items[at * 2 + side])] : [])))));

    /** @param {any} view @param {string} id @param {any[]} items @param {string} none */
    function section(view, id, items, none) {
        const isWhole = state.whole[id] || items.length <= FEW + 2 || search.Text().trim() !== "";
        const shown = isWhole ? items : items.slice(0, FEW);
        const draw = (/** @type {any} */ item) => row(view, item);
        return ui.col({ key: `section-${id}`, w: "full", gap: 6 }, [
            ui.row({ w: "full", px: 10, gap: 8, align: "center" }, [ui.text(t(`section.${id}`), { weight: "medium", color: "text-strong", role: "heading" }), ui.text(String(items.length), { size: 12, color: "text-weaker" }),
                ui.box({ grow: 1 }),
                id === "plugins" && outdated().length > 1 ? ui.button({ text: t("action.updateAll"), size: "small", variant: "neutral", onPress: view.Handler(() => task.spawn(updateAll)) }) : null,
            ].filter(Boolean)),
            items.length ? (id === "skills" ? pairs(shown, draw) : ui.col({ w: "full", gap: 2, role: "list" }, shown.map(draw))) : ui.box({ px: 10, py: 6 }, [ui.text(none, { color: "text-weak", wrap: true })]),
            isWhole ? null : ui.row({ px: 6 }, [ui.button({ text: t("action.all", { count: items.length }), size: "small", variant: "ghost", onPress: view.Handler(() => {
                state.whole[id] = true;
                changed.Fire();
            }) })]),
        ].filter(Boolean));
    }

    /** @param {any} view @param {any[]} items */
    const builtin = (view, items) =>
        ui.col({ key: "section-builtin", w: "full", gap: 6 }, [
            ui.row({}, [ui.row({ key: "builtin", h: 28, px: 10, gap: 6, radius: 6, align: "center", role: "button", hover: "surface-hover", label: t("section.builtin"), onPress: view.Handler(() => {
                state.builtin = !state.builtin;
                changed.Fire();
            }) }, [
                ui.text(t("section.builtin"), { weight: "medium", color: "text-weak" }), ui.text(String(items.length), { size: 12, color: "text-weaker" }), ui.icon(state.builtin ? "chevron-down" : "chevron-right", { size: 14, color: "icon-weak" }),
            ])]),
            state.builtin ? ui.row({ w: "full", px: 10, gap: 6, wrap: true, role: "list" }, items.map((item) => ui.box({ key: `builtin-${item.id}`, h: 24, px: 8, radius: 6, center: true, fill: "surface-3", role: "listitem" }, [ui.text(item.title, { size: 12, color: "text-base", noWrap: true })]))) : null,
        ].filter(Boolean));

    /** @param {any} view */
    function lists(view) {
        const { entries, filter } = state;
        if (!entries) return state.failed ? [ui.col({ px: 10, gap: 10, align: "start" }, [ui.text(state.failed, { color: "text-weak", wrap: true }), ui.button({ text: t("action.retry"), size: "small", variant: "neutral", onPress: view.Handler(() => task.spawn(load)) })])] : state.slow ? [ui.box({ px: 10 }, [ui.loader({ size: 16 })])] : [];
        const matches = matcher(search.Text());
        const isSearching = search.Text().trim() !== "";
        const kinds = ["plugins", "connectors", "skills"].filter((kind) => filter === "all" || filter === kind);
        const found = kinds.map((kind) => ({ kind, items: /** @type {any} */ (entries)[kind].filter(matches) })).filter(({ items }) => items.length || !isSearching);
        const own = entries.builtin.filter(matches);
        const showOwn = own.length > 0 && kinds.includes("plugins");
        if (!found.length && !showOwn) return [ui.box({ px: 10 }, [ui.text(t("search.none"), { color: "text-weak", wrap: true })])];
        return [...found.map(({ kind, items }) => section(view, kind, items, t(`none.${kind}`))), ...(showOwn ? [builtin(view, own)] : [])];
    }

    /** @param {any} view */
    const body = (view) =>
        ui.col({ key: "plugins-scroll", w: "full", grow: 1, minH: 0, scrollY: true, align: "center", px: 24, pb: 40 }, [
            ui.col({ w: "full", maxW: 860, gap: 26 }, [
                ui.col({ w: "full", px: 10, gap: 18 }, [
                    ui.row({ w: "full", align: "center", gap: 8 }, [
                        ui.text(t("page.title"), { size: 24, weight: "medium", color: "text-strong", role: "heading" }),
                        ui.box({ grow: 1 }),
                        state.slow && state.entries ? ui.loader({ size: 14 }) : null,
                        ui.box({ key: "plugins-more", w: 32, h: 32, radius: 8, center: true, role: "button", label: t("action.more"), help: t("action.more"), hover: "surface-hover", menuTrigger: true, onPress: view.Handler(() => task.spawn(pageMenu)) }, [ui.icon("outline-dots", { size: 18, color: "icon-base" })]),
                    ].filter(Boolean)),
                    ui.row({ w: "full", gap: 10, align: "center" }, [
                        ui.box({ grow: 1, minW: 0 }, [ui.field({ editor: search, w: "full", icon: "magnifying-glass", clearable: Boolean(search.Text()), label: t("search"), placeholder: t("search") })]),
                        ui.segmented({ value: state.filter, showLabels: true, label: t("filter"), items: ["all", "plugins", "connectors", "skills"].map((id) => ({ id, label: t(`filter.${id}`) })), onChange: view.Handler((/** @type {any} */ event) => {
                            state.filter = event.value;
                            changed.Fire();
                        }) }),
                        ui.button({ key: "plugins-add", text: t("action.add"), icon: "plus", variant: "primary", menuTrigger: true, onPress: view.Handler(() => task.spawn(addMenu)) }),
                    ]),
                    state.failed && state.entries ? ui.text(state.failed, { size: 12, color: "status-danger", wrap: true }) : null,
                ].filter(Boolean)),
                ...lists(view),
            ]),
        ]);

    const version = () => `${changed.Version()}:${search.Version()}`;

    function openPage() {
        if (page.isOpen()) return page.close();
        if (!page.open()) Dialog.Open("page");
        task.spawn(load);
    }

    ctx.AddSlot({ id: "page", at: "window.overlay", render: (view, props) => page.render(view, props, version(), () => body(view)) });
    named(() => ctx.AddDialog({ id: "page", title: t("page.title"), size: "x-large", render: (/** @type {any} */ view) => view.Memo("page-dialog", version(), () => ui.col({ w: "full", h: "full", pt: 24 }, [body(view)])) }));

    named(() => ctx.AddDialog({
        id: DETAILS,
        title: t("action.details"),
        size: "normal",
        onDismiss: () => closed(),
        render: (/** @type {any} */ view) => view.Memo("details", version(), () => {
            const { entries } = state;
            const item = entries && [...entries.plugins, ...entries.connectors, ...entries.skills].find((entry) => entry.key === state.details);
            if (!item) return ui.dialogHeader({ title: t("action.details") });
            const told = mark(item);
            const parts = item.features ? ["server", "tui", "gui"].filter((part) => item.features[part]).map((part) => t(`part.${{ server: "server", tui: "terminal", gui: "window" }[part]}`)) : [];
            const facts = [
                [t("detail.kind"), t(`kind.${item.kind}`)],
                [t("detail.status"), told ? told.text : t(`${item.on ? "status.on" : "status.off"}${item.kind === "connector" ? ".connector" : ""}`)],
                [t("detail.version"), item.version],
                [t("detail.author"), item.author],
                [t("detail.parts"), parts.join("\n")],
                [t("detail.id"), item.id],
                [t("detail.from"), item.from],
                [t(item.kind === "connector" ? "detail.runs" : "detail.source"), item.target.replace(/^\/(Users|home)\/[^/]+/, "~")],
            ].filter(([, value]) => value);
            return ui.col({ w: "full" }, [
                ui.dialogHeader({ title: item.title, closeLabel: t("action.close") }),
                ui.col({ w: "full", maxH: 460, px: 16, pt: 4, pb: 16, gap: 14, scrollY: true }, [
                    item.description ? ui.text(item.description, { color: "text-base", wrap: true, selectable: true }) : null,
                    ui.col({ w: "full", gap: 8 }, facts.map(([name, value]) => ui.row({ w: "full", gap: 12, align: "start" }, [ui.box({ w: 110 }, [ui.text(name, { color: "text-weak" })]), ui.text(value, { grow: 1, minW: 0, ...(value.length > 56 && !value.includes(" ") ? { truncate: true, help: value } : { wrap: true }), color: "text-base", selectable: true })]))),
                    item.error ? ui.box({ w: "full", pad: 12, radius: 8, fill: "surface-3" }, [ui.text(item.error.slice(0, 2000), { size: 12, mono: true, color: "status-danger", wrap: true, selectable: true })]) : null,
                    item.kind === "plugin" && !item.removable ? ui.text(t("detail.foreign"), { size: 12, color: "text-weak", wrap: true }) : null,
                ].filter(Boolean)),
            ]);
        }),
    }));

    // Tells a plugin that fills the sidebar how much is taken.
    Contracts.Register("sidebar.layout", { at: "sidebar.section", height: 23 });

    // Looks like the app's own entries above it.
    ctx.AddSlot({
        id: "nav",
        at: "sidebar.section",
        order: -90,
        render: (view) => {
            page.seen();
            // The app leaves 10 points above plugins' sections and 8 between them, and 3 between its own entries.
            const isFirst = Contracts.List("sidebar.layout").filter((item) => item.at === "sidebar.section").length < 2;
            return view.Memo("nav", `${page.version()}:${isFirst}`, () =>
                ui.row({
                    mt: isFirst ? -7 : -5, w: "full", h: 28, px: 8, gap: 8, align: "center", radius: 6,
                    role: "button", label: t("page.title"), hoverGroup: true, hover: "surface-hover", press: "surface-press",
                    ...(page.isOpen() ? { fill: "surface-press" } : {}),
                    onPress: view.Handler(openPage),
                }, [
                    page.ruler(view),
                    ui.icon("opencode-plugins:puzzle", { size: 16, color: page.isOpen() ? "text-chrome" : "text-faint", hoverGroupColor: "text-chrome" }),
                    ui.text(t("page.title"), { color: page.isOpen() ? "text-chrome" : "text-faint", hoverGroupColor: "text-chrome", truncate: true, grow: 1 }),
                    outdated().length ? ui.text(String(outdated().length), { size: 12, weight: "medium", color: "text-interactive" }) : null,
                ].filter(Boolean)));
        },
    });

    task.spawn(async () => {
        await task.wait(CHECKS.first);
        while (true) {
            await propose();
            await task.wait(CHECKS.next);
        }
    });

    named(() => ctx.AddCommand({ id: "open", title: t("page.title"), description: t("page.about"), run: openPage }));
    named(() => ctx.AddCommand({ id: "add", title: t("command.add"), run: () => {
        if (!page.isOpen()) openPage();
        adding.open();
    } }));
    // The app's own shortcut, which would move the sidebar without telling the page.
    named(() => ctx.AddCommand({ id: "sidebar", title: t("action.sidebar"), bind: "mod+shift+b", follows: "sidebar", hidden: true, editable: true, enabled: page.watch, run: page.toggleSidebar }));
});
