const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const { projectsOf, joined, loose, isLoose, isScratch, moved, worked, placeOf, projectAt, ago } = require("./model.js");
const { lookOf } = require("./looks.js");

const PANEL = "project";
const ICON = "opencode-projects:project";
/** Where the app's sidebar ends and how high its parts are, in points. The app doesn't tell. */
const SIDEBAR = { above: 189, below: 33, side: 14, gap: 8, foot: 10, gauge: 24 };
/** How far the app's New session is above the list, without what other plugins put between them. */
const NEW = 134;
/** How far the rows of the menu are from each other. The app has four: New session, Home, Search and Automations. */
const ROW = 31;
/** How many sessions of no project are listed at first. */
const LOOSE = 6;
/** A screen shown this long after it was asked for here is the one asked for, in milliseconds. */
const ASKED = 2000;
/** How far the sidebar's rows are from the window's edge. */
const START = 11;
/** The app fades in all that is new. This is over before it can be seen, and holds for all inside. */
const SUDDEN = "fade spring:0.001";
const CLEAR = ui.hex("#00000000");
/** The ruler starts this far into the list, so that it has fewer lines. */
const SKIP = 100;

module.exports = plugin.defineWindow((ctx) => {
    const Server = ctx.GetService("Server");
    const Sessions = ctx.GetService("Sessions");
    const Tabs = ctx.GetService("Tabs");
    const Layout = ctx.GetService("Layout");
    const Menu = ctx.GetService("Menu");
    const Links = ctx.GetService("Links");
    const Workspace = ctx.GetService("Workspace");
    const Commands = ctx.GetService("Commands");
    const Contracts = ctx.GetService("Contracts");
    const System = ctx.GetService("System");
    const Store = ctx.GetService("Store");
    const Toast = ctx.GetService("Toast");
    const App = ctx.GetService("App");
    const Composer = ctx.GetService("Composer");
    const Dialog = ctx.GetService("Dialog");
    const Popover = ctx.GetService("Popover");
    const I18n = ctx.GetService("I18n");
    const data = require("./data.js")(Server);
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

    const pinned = Store.Value("pinned", /** @type {string[]} */ ([]));
    const hidden = Store.Value("hidden", /** @type {string[]} */ ([]));
    /** The app's own list of sessions stays under the projects. */
    const builtin = Store.Value("builtin", false);

    /** By a project's key: the icon and color chosen for it. */
    const looks = Store.Value("looks", /** @type {Record<string, { icon?: string, color?: string }>} */ ({}));
    /** By a project's key: names of projects the server keeps none for. */
    const names = Store.Value("names", /** @type {Record<string, string>} */ ({}));
    /** The sections of the list and of the panel that are closed. */
    const closed = Store.Value("closed", /** @type {string[]} */ ([]));
    /** The side panel shows, as the user left it last, wherever that was. The app keeps it for each session. */
    const aside = Store.Value("aside", true);

    const state = {
        raw: /** @type {any} */ (null),
        failed: false,
        showHidden: false,
        /** By a project's key: its sessions, newest first. */
        sessions: /** @type {Record<string, { list: any[], next?: string[], failed?: boolean }>} */ ({}),
        /** By a session's id. */
        artifacts: /** @type {Record<string, any>} */ ({}),
        /** By a project's key: the session last open in this window. */
        last: /** @type {Record<string, string>} */ ({}),
        /** What is on screen comes with its project beside it, if the side panel shows. */
        beside: false,
        /** By a session's id: the document shown in place of the lists. */
        reading: /** @type {Record<string, { name: string, path: string, text?: string }>} */ ({}),
        /** The session the window showed before. */
        before: "",
        /** When a screen was asked for here, which comes with the project beside it. */
        asked: 0,
        /** The user picks a folder for a new project. */
        adding: false,
        /** What the window showed before: the kind of screen and its folder. */
        was: "",
        from: "",
        /** The empty folder that waits for the next session of no project. */
        free: "",
        allLoose: false,
        /** The row under the pointer. */
        over: "",
        /** The width given to the project, or by the user since. */
        side: 0,
        /** What the foot of the sidebar had lost to the list. */
        squeeze: 0,
        row: SKIP,
        width: 1200,
    };

    for (const value of [pinned, hidden, builtin, looks, names, closed]) value.Changed.Connect(() => changed.Fire());

    const known = () => joined(state.raw ? state.raw.projects : []);
    const all = () => (state.raw ? projectsOf(state.raw.projects, state.raw.sessions, { pinned: pinned.Get(), hidden: hidden.Get(), names: names.Get() }) : []);
    const keyOf = (/** @type {any} */ session) => placeOf(session.projectId || session.projectID, session.directory || session.location.directory, known()).key;

    /** The project of the session or draft on screen. */
    function current() {
        const route = App.Route();
        if (route.kind === "session" && route.sessionId) {
            const session = Sessions.Get(route.sessionId);
            const key = session ? keyOf(session) : "";
            return all().find((item) => item.key === key);
        }
        return route.kind === "draft" && route.directory && !isScratch(route.directory) ? projectAt(all(), route.directory) : undefined;
    }

    async function loadProjects() {
        let raw = await data.projects();
        // The server may still be starting.
        for (let tries = 0; !raw && tries < 5; tries++) {
            await task.wait(1);
            raw = await data.projects();
        }
        state.failed = !raw;
        if (raw) state.raw = raw;
        if (raw) settle();
        changed.Fire();
        if (raw && (!state.free || raw.sessions.some((/** @type {any} */ item) => item.location.directory === state.free))) await prepare();
    }

    /** What was chosen for a project stays when the server gives its folder another id. */
    function settle() {
        const ids = known();
        const now = (/** @type {string} */ key) => (ids.get(key) || { id: key }).id;
        for (const keys of [pinned, hidden]) {
            const next = [...new Set(keys.Get().map(now))];
            if (next.join() !== keys.Get().join()) keys.Set(next);
        }
        for (const kept of [looks, names]) {
            const entries = Object.entries(/** @type {Record<string, any>} */ (kept.Get()));
            if (entries.every(([key]) => now(key) === key)) continue;
            // What is under the id of today counts.
            kept.Set(Object.fromEntries([...entries.filter(([key]) => now(key) !== key), ...entries.filter(([key]) => now(key) === key)].map(([key, value]) => [now(key), value])));
        }
    }

    /** Has an empty folder ready, as a session needs one even when it is of no project. */
    async function prepare() {
        const route = App.Route();
        const folders = [state.free, route.directory, ...all().map((item) => item.directory)].filter(Boolean).slice(0, 3);
        for (const directory of folders) {
            const { info } = await settings.call({ directory }, "scratch", { used: state.free });
            if (!info) continue;
            state.free = info.folder;
            return;
        }
    }

    /** A new session of no project. False while there is no folder for it. */
    function startFree() {
        if (!state.free) return false;
        state.beside = false;
        state.asked = System.Now();
        Layout.NewDraft(state.free);
        changed.Fire();
        return true;
    }
    const isAsked = () => System.Now() - state.asked < ASKED;

    /** @param {any} project @param {boolean} [more] */
    async function loadSessions(project, more) {
        const old = state.sessions[project.key];
        const page = await data.sessions(project, more && old ? old.next : undefined);
        if (!page) {
            if (!old) state.sessions[project.key] = { list: [], failed: true };
        } else if (more && old) {
            state.sessions[project.key] = { list: [...old.list, ...page.sessions.filter((/** @type {any} */ item) => !old.list.some((known) => known.id === item.id))], next: page.next };
        } else {
            // What "Show more" brought stays.
            const rest = old ? old.list.slice(page.sessions.length).filter((item) => !page.sessions.some((/** @type {any} */ fresh) => fresh.id === item.id)) : [];
            state.sessions[project.key] = { list: [...page.sessions, ...rest], next: rest.length && old ? old.next : page.next };
        }
        changed.Fire();
    }

    /** @type {Record<string, boolean>} */
    const reading = {};
    /** @param {string} id */
    async function loadArtifacts(id) {
        const session = Sessions.Get(id);
        if (!session || reading[id]) return;
        reading[id] = true;
        try {
            const info = Object.values(state.sessions).flatMap((item) => item.list).find((item) => item.id === id);
            const found = await data.artifacts(id, session.directory, info ? info.subpath : undefined);
            if (found) state.artifacts[id] = found;
            else if (!state.artifacts[id]) state.artifacts[id] = { failed: true };
        } finally {
            delete reading[id];
        }
        changed.Fire();
    }

    /** Reads what the screen shows: the project's sessions, and what the open session made. */
    function refresh() {
        const project = current();
        if (project && isShown()) task.spawn(() => loadSessions(project));
        if (project && isShown() && !settings.info(project.key)) task.spawn(() => settings.load(project));
        const route = App.Route();
        if (route.kind === "session" && route.sessionId && isShown()) task.spawn(() => loadArtifacts(/** @type {string} */ (route.sessionId)));
    }
    const isShown = () => {
        const route = App.Route();
        return route.kind === "draft" ? state.beside : route.kind === "session" && Layout.PanelState(PANEL) === "visible";
    };

    // Events come in bursts while an agent works.
    let due = false;
    function soon() {
        if (due) return;
        due = true;
        task.delay(1.5, () => {
            due = false;
            task.spawn(loadProjects);
            refresh();
        });
    }
    Server.OnEvent("session.").Connect((/** @type {any} */ event) => {
        if (/\.(created|updated|deleted|idle|archived|moved|execution|step)|title/.test(event.type)) soon();
    });
    // Changed here, in another window or by an agent.
    Server.OnEvent("rpc.opencode-projects.updated").Connect(() => {
        for (const project of all()) if (settings.known().includes(project.key)) task.spawn(() => settings.load(project));
    });
    Server.OnEvent("project.").Connect(soon);
    Workspace.Removed.Connect(soon);
    let statuses = "";
    Sessions.Changed.Connect(() => {
        const now = Sessions.List().map((item) => `${item.id}${item.status}`).join();
        if (now === statuses) return;
        statuses = now;
        changed.Fire();
        soon();
    });

    /** In the titlebar, where tabs are on top and there is no sidebar. @type {any} */
    let bar = null;
    const shell = require("./shell.js")({ ctx, ui, task, changed, onTop: (isTop) => {
        if (bar) bar.Withdraw();
        bar = isTop ? ctx.AddSlot({
            id: "titlebar", at: "titlebar.end", order: 1,
            render: (view) => view.Memo("titlebar", String(changed.Version()), () => {
                const shown = terminal.isOpen();
                return ui.row({}, [ui.box({ key: "terminal-button", w: 32, h: 28, radius: 6, center: true, role: "button", label: terminal.label(), help: terminal.label(), fill: shown ? "surface-press" : undefined, hover: "surface-hover", press: "surface-press", onPress: view.Handler(terminal.toggle) }, [
                    ui.icon("terminal", { size: 16, color: shown ? "text-strong" : "icon-weak" }),
                ])]);
            }),
        }) : null;
    } });

    const wide = () => state.row + SIDEBAR.side;
    const sidebar = () => (shell.isDocked() ? wide() : 0);
    const half = () => Math.round((state.width - sidebar()) / 2);

    /** @param {string} id @param {boolean} [evenly] */
    function openBeside(id, evenly) {
        if (Layout.Narrow()) return;
        Layout.OpenPanel(PANEL, { sessionId: id });
        // The app has a width for each session, which would make the chat jump from one to the next.
        if (evenly || !state.side) state.side = half();
        Layout.ResizeSide(state.side);
        // A chat that just began gets the app's own width after this.
        const turn = ++settling;
        task.delay(0.5, () => {
            if (turn !== settling) return;
            const route = App.Route();
            if (route.kind === "session" && route.sessionId === id && Layout.PanelState(PANEL) === "visible") Layout.ResizeSide(state.side);
            task.delay(0.5, () => {
                if (turn === settling) settling = 0;
            });
        });
    }
    /** Not 0 while a width was just set, so that only the user's own changes are remembered. */
    let settling = 0;

    /** @param {any} project */
    function openProject(project) {
        beside();
        const list = state.sessions[project.key];
        const last = state.last[project.key];
        const id = last && (!list || list.list.some((item) => item.id === last)) && Sessions.Get(last) ? last : project.latest && project.latest.id;
        if (!id) return Layout.NewDraft(project.directory);
        const route = App.Route();
        if (route.kind === "session" && route.sessionId === id) {
            if (state.beside) openBeside(id, true);
            refresh();
            return;
        }
        evenly = true;
        Tabs.Open({ sessionId: id });
    }
    let evenly = false;
    function beside() {
        state.beside = aside.Get();
        state.asked = System.Now();
        changed.Fire();
    }

    /** @param {boolean} shows */
    function remember(shows) {
        const session = Sessions.Routed();
        state.beside = shows && !(session && isLoose(session));
        aside.Set(shows);
        changed.Fire();
    }

    /** What the app's side region of a session was when it last held still. */
    const region = { id: "", open: false, since: 0 };
    /** The app or this plugin opens and hides it for this long after a session comes on screen, in milliseconds. */
    const SETTLES = 700;
    /** Whether the user opened or closed the side region since the last look, with whatever is in it. @param {string} id */
    function turned(id) {
        if (!id || Layout.Narrow()) {
            region.id = "";
            return false;
        }
        const open = Layout.RegionOpen(id);
        const before = region.id === id && System.Now() - region.since > SETTLES ? region.open : undefined;
        if (region.id !== id) region.since = System.Now();
        Object.assign(region, { id, open });
        return before !== undefined && before !== open && open !== aside.Get();
    }

    /** Hides the side region, whichever panel is in it, and keeps its tabs. @param {string} id @param {number} [tries] */
    function hide(id, tries = 4) {
        if (Layout.Narrow() || !Layout.RegionOpen(id)) return;
        // Terminals are mostly below the chat, and that region stays.
        const keys = [PANEL, ...Layout.StoredPanels(id).toSorted((a, b) => Number(a.startsWith("terminal:")) - Number(b.startsWith("terminal:")))];
        const key = keys.find((item) => Layout.PanelState(item, id) === "visible");
        if (key) Layout.HidePanel(key, { sessionId: id, transition: "none" });
        if (tries) task.delay(0.08, () => {
            if (state.before === id && !aside.Get()) hide(id, tries - 1);
        });
    }

    App.RouteChanged.Connect((/** @type {any} */ route) => {
        const id = route.kind === "session" ? route.sessionId || "" : "";
        const { was, from } = state;
        Object.assign(state, { was: route.kind, from: route.directory || "" });
        if (route.kind === "draft") {
            if (state.adding && route.directory !== from) state.beside = aside.Get();
            else if (!isAsked()) {
                // The app's own New session, which takes the project of the last screen along. One with a text is
                // an old draft, or comes from another plugin.
                state.beside = false;
                if (was && was !== "draft" && was !== "home" && !isScratch(route.directory || "") && Composer.IsEmpty() && startFree()) return;
            }
            state.adding = false;
        }
        if (id || route.kind === "draft") {
            if (turned(state.before)) remember(region.open);
            const session = id ? Sessions.Get(id) : undefined;
            if (session && isLoose(session)) state.beside = false;
            if (id && state.beside && id !== state.before) openBeside(id, evenly || !state.before);
            if (id && !aside.Get()) hide(id);
            state.before = id;
            state.asked = 0;
            evenly = false;
        }
        const project = current();
        if (id && project) state.last[project.key] = id;
        // A session shows its lists again when it is opened again.
        for (const other of Object.keys(state.reading)) if (other !== id) delete state.reading[other];
        changed.Fire();
        task.delay(0.1, refresh);
    });

    /** @param {string} id */
    const openSession = (id) => {
        beside();
        Tabs.Open({ sessionId: id });
    };

    /** Shows a document as it reads. The app opens files for plugins as their source only. @param {any} file @param {any} session */
    async function read(file, session) {
        const shown = { name: file.name, path: file.path };
        state.reading[session.id] = shown;
        changed.Fire();
        const result = await Workspace.ReadFileAsync(file.path);
        if (state.reading[session.id] !== shown) return;
        if (result && typeof result.text === "string") state.reading[session.id] = { ...shown, text: result.text };
        else {
            delete state.reading[session.id];
            Workspace.OpenFile(session.id, file.path, { preview: true });
        }
        changed.Fire();
    }

    /** @param {any} view @param {any} session @param {{ name: string, path: string, text?: string }} shown */
    const reader = (view, session, shown) =>
        ui.col({ w: "full", h: "full", pt: 8 }, [
            ui.row({ w: "full", h: 40, px: 12, gap: 8, align: "center" }, [
                small(view, "read-back", "outline-arrow-left", t("action.back"), () => {
                    delete state.reading[session.id];
                    changed.Fire();
                }),
                ui.icon(`file:${shown.name}`, { size: 16 }),
                ui.text(shown.path, { weight: "medium", color: "text-strong", truncate: true, grow: 1 }),
                ui.button({ text: t("action.source"), size: "small", variant: "ghost", onPress: view.Handler(() => Workspace.OpenFile(session.id, shown.path, { preview: true })) }),
            ]),
            ui.col({ key: `read-${shown.path}`, w: "full", grow: 1, minH: 0, px: 20, py: 12, scrollY: true }, [shown.text === undefined ? ui.loader({ size: 14 }) : ui.markdown({ source: shown.text })]),
        ]);

    /** @param {any} file @param {any} session */
    function openFile(file, session) {
        if (file.status === "deleted") return void Commands.Run("review.open");
        if (!file.path.startsWith("/")) {
            if (/\.mdx?$/i.test(file.path)) return void task.spawn(() => read(file, session));
            return Workspace.OpenFile(session.id, file.path, { preview: true });
        }
        // Outside the session's folder.
        if (!Links.Open({ href: file.absolute, sessionId: session.id, exact: true })) Toast.Info(t("file.missing"));
    }

    /** @param {any} value @param {string} key */
    const toggle = (value, key) => value.Set(value.Get().includes(key) ? value.Get().filter((/** @type {string} */ item) => item !== key) : [...value.Get(), key]);

    /** Keeps a project's name where the app keeps it, so that it shows everywhere. @param {any} project @param {string} name */
    async function rename(project, name) {
        const next = name.trim();
        if (!next || next === project.name) return true;
        if (project.id) {
            const answer = await Server.RequestAsync("PATCH", `/api/project/${Server.EncodeUri(project.id)}`, { name: next });
            if (!answer.ok) return false;
            const own = state.raw.projects.find((/** @type {any} */ item) => item.id === project.id);
            if (own) own.name = next;
        } else names.Set({ ...names.Get(), [project.key]: next });
        changed.Fire();
        return true;
    }
    async function askName(/** @type {any} */ project) {
        const name = await Dialog.PromptAsync({ title: t("action.rename"), initial: project.name, confirmLabel: t("action.save"), cancelLabel: t("action.cancel") });
        if (name && !(await rename(project, name))) Toast.Error(t("list.failed"));
    }

    /** @param {any} project */
    async function projectMenu(project) {
        const apps = Workspace.OpenInApps();
        const at = pinned.Get().indexOf(project.key);
        const picked = await Menu.OpenAsync({
            anchorKey: `more-${project.key}`,
            align: "end",
            minWidth: 200,
            items: [
                { id: "new", title: t("action.new"), icon: "plus" },
                ...(Server.IsLocal() && apps.length ? [{ title: t("action.openIn"), icon: "outline-square-arrow", children: apps.map((/** @type {any} */ app) => ({ id: `app:${app.id}`, title: app.name })) }] : []),
                { kind: "separator" },
                { id: "pin", title: t(project.pinned ? "action.unpin" : "action.pin"), icon: "opencode-projects:pin" },
                { id: "rename", title: t("action.rename"), icon: "pencil-line" },
                ...(project.pinned && pinned.Get().length > 1 ? [{ title: t("action.move"), icon: "selector", children: [{ id: "up", title: t("action.up"), enabled: at > 0 }, { id: "down", title: t("action.down"), enabled: at < pinned.Get().length - 1 }] }] : []),
                { id: "settings", title: t("action.settings"), icon: "settings-gear" },
                { kind: "separator" },
                { id: "hide", title: t(project.hidden ? "action.show" : "action.hide"), icon: "archive" },
            ],
        });
        if (picked === "new") startIn(project);
        if (picked === "settings") settings.open(project);
        if (picked === "pin") toggle(pinned, project.key);
        if (picked === "hide") toggle(hidden, project.key);
        if (picked === "rename") await askName(project);
        if (picked === "up" || picked === "down") pinned.Set(moved(pinned.Get(), project.key, picked === "up" ? -1 : 1));
        if (picked && picked.startsWith("app:")) Workspace.OpenIn(picked.slice(4), project.directory);
    }

    /** @param {any} session */
    async function looseMenu(session) {
        const picked = await Menu.OpenAsync({
            anchorKey: `more-${session.id}`,
            align: "end",
            items: [{ id: "rename", title: t("action.rename"), icon: "pencil-line" }, { id: "archive", title: t("action.archive"), icon: "archive" }],
        });
        if (!picked) return;
        const title = picked === "rename" ? await Dialog.PromptAsync({ title: t("action.rename"), initial: session.title || "", confirmLabel: t("action.save"), cancelLabel: t("action.cancel") }) : null;
        if (picked === "rename" && !title) return;
        const answer = await Server.RequestAsync("PATCH", `/api/session/${session.id}`, title ? { title } : { archived: true });
        if (!answer.ok) Toast.Error(t("list.failed"));
        await loadProjects();
    }

    async function listMenu() {
        const picked = await Menu.OpenAsync({
            anchorKey: "projects-more",
            align: "end",
            items: [
                { id: "hidden", title: t("menu.hidden"), checked: state.showHidden },
                { id: "builtin", title: t("menu.builtin"), checked: builtin.Get() },
            ],
        });
        if (picked === "hidden") state.showHidden = !state.showHidden;
        if (picked === "builtin") builtin.Set(!builtin.Get());
        changed.Fire();
    }

    /** @param {any} project */
    function startIn(project) {
        beside();
        Layout.NewDraft(project.directory);
    }

    /** A project's icon in its color. Its repository's own picture is shown until one is chosen. @param {any} project @param {number} size */
    function avatar(project, size) {
        const chosen = looks.Get()[project.key];
        const { icon, hex } = lookOf(project, chosen);
        const glyph = ui.icon(`opencode-projects:${icon}`, { size, color: hex ? ui.hex(hex) : "text-base" });
        const src = !chosen && (project.icon.override || project.icon.url);
        return src ? ui.box({ w: size, h: size, radius: 4, clip: 4 }, [ui.image({ src, w: size, h: size, fit: "cover" }, glyph)]) : glyph;
    }

    /** A dot for a session that waits or failed, and a spinner for one at work. Gives way to the row's buttons. @param {string | undefined} status */
    function mark(status) {
        if (status === "busy") return ui.icon("opencode-projects:loader-2", { size: 14, spin: true, color: "icon-weak", hoverGroupColor: CLEAR });
        const waits = status === "waiting-permission" || status === "waiting-question";
        return waits || status === "error" ? ui.box({ label: t(waits ? "status.waiting" : "status.error") }, [ui.icon("opencode-projects:dot", { size: 14, color: waits ? "status-warning" : "status-danger", hoverGroupColor: CLEAR })]) : null;
    }
    const URGENT = ["waiting-permission", "waiting-question", "busy", "error"];

    /** @param {any} view @param {string} key @param {string} icon @param {string} label @param {() => void} run @param {any} [more] */
    const small = (view, key, icon, label, run, more) =>
        ui.box({ key, w: 24, h: 24, radius: 5, center: true, role: "button", label, help: label, hover: "surface-press", onPress: view.Handler(run), ...more }, [ui.icon(icon, { size: 14, color: "icon-weak" })]);

    const settings = require("./settings.js")({ ctx, ui, t, named, changed, small, avatar, looks, rename, isPinned: (/** @type {string} */ key) => pinned.Get().includes(key), isHidden: (/** @type {string} */ key) => hidden.Get().includes(key), togglePinned: (/** @type {string} */ key) => toggle(pinned, key), toggleHidden: (/** @type {string} */ key) => toggle(hidden, key), find: (/** @type {string} */ key) => all().find((item) => item.key === key) });

    /** Where a new terminal starts: in what is on screen. */
    function folder() {
        const route = App.Route();
        const session = route.kind === "session" && route.sessionId ? Sessions.Get(route.sessionId) : undefined;
        const place = session ? session.directory : route.kind === "draft" ? route.directory : "";
        return place && !isScratch(place) ? place : "";
    }

    /**
     * A row of the menu, as the app draws its own.
     * @param {any} view @param {{ key: string, icon: string, name: string, help?: string, command: string, bright: boolean, filled?: boolean, run: () => void }} row
     */
    function entry(view, { key, icon, name, help, command, bright, filled, run }) {
        const color = bright ? "text-strong" : "text-faint";
        return ui.row({ key, w: "full", h: 28, px: 8, gap: 8, radius: 6, align: "center", hoverGroup: true, role: "button", label: help || name, ...(help ? { help, helpSide: "right" } : {}), ...(filled ? { fill: "surface-press" } : {}), hover: "surface-hover", press: "surface-press", onPress: view.Handler(run) }, [
            ui.icon(icon, { size: 16, color, hoverGroupColor: "text-strong" }),
            ui.text(name, { size: 13, color, hoverGroupColor: "text-strong", truncate: true, grow: 1 }),
            Commands.Keybind(command) ? ui.box({ revealOnHover: true }, [ui.keybind({ command })]) : null,
        ].filter(Boolean));
    }
    const terminal = require("./terminal.js")({ ctx, ui, t, named, changed, folder, ask: settings.call, shell, entry, side: sidebar });

    /** The repositories the project has besides its own. @param {any} view @param {any} project */
    function repositories(view, project) {
        const info = settings.info(project.key);
        if (!info || !info.repositories.length) return null;
        return ui.row({ key: "repositories", w: "full", px: 8, pb: 8, gap: 6, wrap: true, role: "list", label: t("settings.repos") }, info.repositories.map((/** @type {any} */ item) =>
            ui.row({ key: `chip-${item.name}`, h: 22, px: 7, gap: 5, radius: 5, align: "center", fill: "surface-3", hover: "surface-hover", role: "button", label: item.name, help: item.description || item.folder || item.url, onPress: view.Handler(() => settings.open(project)) }, [
                ui.icon("opencode-projects:repo", { size: 12, color: item.state === "missing" ? "status-danger" : "icon-weak" }),
                ui.text(item.name, { size: 12, color: "text-base", noWrap: true }),
            ]),
        ));
    }

    /** A row of the list: an icon, a name, and at the end a mark that the buttons take the place of. @param {any} view @param {any} item */
    const listRow = (view, { key, icon, name, hint, help, selected, status, faded, open, buttons }) => {
        const over = state.over === key;
        return ui.row({
            key: `project-${key}`, w: "full", h: 32, radius: 8, align: "center", hoverGroup: true, hover: "surface-hover", fill: selected ? "surface-selected" : undefined, opacity: faded ? 0.5 : 1, role: "listitem",
            onHover: view.Handler((/** @type {any} */ event) => {
                const next = event.entered ? key : state.over === key ? "" : state.over;
                if (next === state.over) return;
                state.over = next;
                changed.Fire();
            }),
        }, [
            ui.row({ key: `open-${key}`, grow: 1, minW: 0, h: 32, pl: 8, pr: over ? 28 * buttons.length + 4 : status ? 28 : 8, gap: 10, align: "center", role: "button", label: name, help, onPress: view.Handler(open) }, [
                icon,
                ui.text(name, { color: selected ? "text-strong" : "text-base", hoverGroupColor: "text-strong", truncate: true, shrink: true }),
                hint ? ui.text(`…/${hint}`, { size: 12, color: "text-faint", truncate: true, shrink: true }) : null,
            ].filter(Boolean)),
            ui.row({ pin: { right: 8, top: 9 }, align: "center" }, [mark(status)].filter(Boolean)),
            ui.row({ pin: { right: 4, top: 4 }, gap: 2, align: "center", revealOnHover: true }, buttons),
        ]);
    };

    /** @param {any} view @param {any} project @param {boolean} selected @param {string | undefined} status */
    const projectRow = (view, project, selected, status) =>
        listRow(view, {
            key: project.key, icon: avatar(project, 18), name: project.name, hint: project.hint, help: project.directory, selected, status, faded: project.hidden, open: () => {
                Popover.Close();
                openProject(project);
            },
            buttons: [
                small(view, `more-${project.key}`, "outline-dots", t("action.more"), () => task.spawn(() => projectMenu(project)), { menuTrigger: true }),
                small(view, `new-${project.key}`, "plus", t("action.new"), () => startIn(project)),
            ],
        });

    /** A session of no project. @param {any} view @param {any} session @param {boolean} selected */
    const looseRow = (view, session, selected) => {
        const live = Sessions.Get(session.id);
        const status = live && live.status && URGENT.includes(live.status) ? live.status : undefined;
        const name = (live && live.title) || session.title || t("sessions.untitled");
        return listRow(view, {
            key: session.id, icon: ui.icon("opencode-projects:message", { size: 18, color: "icon-weak" }), name, help: name, selected, status,
            open: () => {
                Popover.Close();
                state.beside = false;
                Tabs.Open({ sessionId: session.id });
            },
            buttons: [small(view, `more-${session.id}`, "outline-dots", t("action.more"), () => task.spawn(() => looseMenu(session)), { menuTrigger: true })],
        });
    };

    /** A heading that opens and closes what is under it. @param {any} view @param {string} id @param {any[]} rows @param {any[]} [controls] */
    function section(view, id, rows, controls = []) {
        const isClosed = closed.Get().includes(id);
        return ui.col({ key: `section-${id}`, w: "full", gap: 1 }, [
            ui.row({ w: "full", h: 30, pr: 4, align: "center" }, [
                ui.row({ key: `head-${id}`, h: 24, pl: 8, pr: 6, gap: 4, radius: 6, align: "center", hoverGroup: true, role: "button", label: t(`section.${id}`), onPress: view.Handler(() => toggle(closed, id)) }, [
                    ui.text(t(`section.${id}`), { size: 12, weight: "medium", color: "text-faint", hoverGroupColor: "text-base", role: "heading" }),
                    ui.icon(isClosed ? "chevron-right" : "chevron-down", { size: 14, color: "text-faint", hoverGroupColor: "text-base" }),
                ]),
                ui.box({ grow: 1 }),
                ...controls,
            ]),
            ...(isClosed ? [] : rows),
        ]);
    }

    /** What other plugins of this set say they take in a part of the sidebar. @param {string} at */
    const taken = (at) => Contracts.List("sidebar.layout").filter((item) => item.at === at).reduce((sum, item) => sum + item.height + SIDEBAR.gap, 0);
    /** The app ends its sidebar above the terminal. What belongs below is then drawn over the window, by those it is of. */
    const isLow = () => terminal.isHeld() && shell.isDocked();
    /** How high the sidebar's foot is. Without anything else there, it has room for the gauge alone. */
    const foot = () => (taken("sidebar.footer") || SIDEBAR.gauge + SIDEBAR.gap) - SIDEBAR.gap;
    const room = () => height - terminal.height() - SIDEBAR.above - taken("sidebar.section") - SIDEBAR.below - SIDEBAR.foot - foot() - state.squeeze;
    /** The same down to the window's end. */
    const deep = () => room() + terminal.height();
    /** Something else is in the foot of the app's own sidebar, so the list stays above it. */
    const isDeep = () => isLow() && fits() && !state.squeeze;
    const fits = () => !builtin.Get() && !Layout.Narrow() && room() > 100;

    // Something else may be in the sidebar, such as the app's button for its own update. It would push the foot
    // out of the window, so the list gives way by as much as the foot has lost.
    let seen = 0;
    let measured = "";
    function measure() {
        const now = measured;
        task.delay(0.3, () => {
            if (now === measured && terminal.isMoving()) return measure();
            if (now !== measured || !fits() || seen >= foot()) return;
            state.squeeze += foot() - seen;
            changed.Fire();
            // More than the whole foot may have been lost.
            measured = `${state.squeeze}`;
            measure();
        });
    }
    ctx.AddSlot({
        id: "gauge",
        at: "sidebar.footer",
        order: -1000,
        render: (view) => {
            changed.Version();
            if (!fits()) return null;
            const lines = foot();
            const others = taken("sidebar.footer") > 0;
            return ui.box({ w: "full", h: others ? 0 : lines, mb: others ? -SIDEBAR.gap : 0 }, [
                ui.box({ key: `gauge-${lines}`, pin: { left: 0, right: 0, top: 0 }, h: lines, opacity: 0 }, [
                    ui.virtualList({
                        w: "full", count: lines, estimatedRowHeight: 1, version: "1", scrollY: false, renderRow: () => ui.box({ h: 1 }),
                        onVisibleRows: view.Handler((/** @type {any} */ event) => {
                            seen = event.last + 1;
                            measured = `${seen}:${lines}:${height}`;
                            measure();
                        }),
                    }),
                ]),
            ]);
        },
    });

    // To learn the window's size, and what the user does with the side panel.
    let height = 0;
    ctx.AddSlot({
        id: "size",
        at: "window.overlay",
        render: (view, props) => {
            const { width: w = 0, height: h = 0 } = props;
            if (w !== state.width || h !== height) {
                state.width = w;
                height = h;
                terminal.fit(w, h);
                task.defer(() => changed.Fire());
            }
            changed.Version();
            const route = App.Route();
            // Read here, so that this is drawn again when the user opens or closes the side region.
            Layout.PanelState(PANEL);
            if (route.kind === "session" && turned(route.sessionId || "")) task.defer(() => remember(region.open));
            const isTop = shell.isTop();
            const project = current();
            return ui.box({ w: "full", h: "full" }, [
                state.row > SKIP ? shell.cover(view, wide(), t("action.sidebar")) : null,
                terminal.rest(view),
                isDeep() ? ui.box({ key: "low", enter: SUDDEN, exit: "none", pin: { left: START, top: SIDEBAR.above + taken("sidebar.section") + 3 }, w: state.row, h: deep() }, [
                    view.Memo("low", listVersion(deep()), () => ui.col({ key: "projects-low", enter: SUDDEN, exit: "none", w: "full", h: deep(), gap: 10, scrollY: true, role: "list", label: t("list.title") }, listOf(view))),
                ]) : null,
                // The app's own Home, which lists the sessions that the projects have.
                isTop && !Layout.Narrow() && route.kind !== "settings" ? ui.box({ key: "projects-button", pin: { left: shell.isFull() ? 8 : 84, top: 8 }, w: 36, h: 28, fill: "bg-weak" }, [
                    ui.box({ w: 36, h: 28, radius: 6, center: true, role: "button", label: t("list.title"), help: t("list.title"), menuTrigger: true, hover: "surface-hover", press: "surface-press", fill: Popover.IsOpen("projects") ? "surface-press" : undefined, onPress: view.Handler(() => Popover.Toggle({ id: "projects", anchorKey: "projects-button", side: "bottom", align: "start", gap: 6 })) }, [ui.icon("opencode-projects:folder", { size: 16, color: "icon-weak" })]),
                ]) : null,
                // Where the app has its button in a session.
                route.kind === "draft" && !aside.Get() && !Layout.Narrow() && project ? ui.box({ key: "draft-aside", pin: { right: 20, top: isTop ? 54 : 18 }, w: 28, h: 28, radius: 6, center: true, role: "button", label: t("command.open"), help: t("command.open"), hover: "surface-hover", press: "surface-press", onPress: view.Handler(() => remember(true)) }, [ui.icon("layout-right-partial", { size: 16, color: "icon-weak" })]) : null,
            ].filter(Boolean));
        },
    });

    /** Tells the sidebar's width: as many one-point lines show as it is wide. @param {any} view */
    const ruler = (view) =>
        ui.box({ key: "ruler", pin: { left: SKIP, right: 0, top: 0 }, opacity: 0 }, [
            ui.box({ w: "full", aspect: 1 }, [
                ui.virtualList({
                    // A list that got higher tells only of a few lines more, so each new width starts a new one.
                    key: `lines-${state.row}`, w: "full", h: "full", count: 600, estimatedRowHeight: 1, version: "1",
                    renderRow: () => ui.box({ h: 1 }),
                    onVisibleRows: view.Handler((/** @type {any} */ event) => {
                        const row = SKIP + event.last;
                        if (row === state.row) return;
                        state.row = row;
                        changed.Fire();
                    }),
                }),
            ]),
        ]);

    Contracts.RegistryChanged("sidebar.page").Connect(() => task.defer(() => changed.Fire()));

    /** What the list depends on. @param {number} space */
    function listVersion(space) {
        const route = App.Route();
        return `${changed.Version()}:${route.kind}:${route.sessionId}:${route.directory}:${space}`;
    }

    /** The list of projects, and of sessions of none. @param {any} view */
    function listOf(view) {
        const route = App.Route();
        // A plugin's page is over the project, and has an entry of its own.
        const now = Contracts.List("sidebar.page").length ? undefined : current();
        /** @type {Record<string, string>} */
        const status = {};
        for (const session of Sessions.List()) {
            const rank = URGENT.indexOf(session.status || "");
            if (rank < 0) continue;
            const key = keyOf(session);
            if (!status[key] || rank < URGENT.indexOf(status[key])) status[key] = session.status || "";
        }
        const list = all().filter((item) => state.showHidden || !item.hidden);
        const free = state.raw ? loose(state.raw.sessions) : [];
        const quiet = (/** @type {string} */ text) => ui.box({ px: 8, py: 6 }, [ui.text(text, { color: "text-faint", wrap: true })]);
        const rows = (/** @type {any[]} */ items) => items.map((item) => projectRow(view, item, Boolean(now && now.key === item.key), status[item.key]));
        const pins = list.filter((item) => item.pinned);
        const others = list.filter((item) => !item.pinned);
        const controls = [
            small(view, "projects-more", "outline-dots", t("action.more"), () => task.spawn(listMenu), { menuTrigger: true }),
            small(view, "projects-add", "plus", t("action.add"), () => {
                state.adding = true;
                Layout.OpenProject(route.server || "local");
            }),
        ];
        return !state.raw
            ? [section(view, "projects", [state.failed ? ui.col({ px: 8, py: 6, gap: 8, align: "start" }, [ui.text(t("list.failed"), { color: "text-faint", wrap: true }), ui.button({ text: t("action.retry"), size: "small", variant: "neutral", onPress: view.Handler(() => task.spawn(loadProjects)) })]) : ui.box({ px: 8, py: 6 }, [ui.loader({ size: 14 })])], controls)]
            : [
                  pins.length ? section(view, "pinned", rows(pins)) : null,
                  section(view, "projects", others.length ? rows(others) : pins.length ? [] : [quiet(t("list.empty"))], controls),
                  free.length ? section(view, "loose", [
                      ...free.slice(0, state.allLoose ? free.length : LOOSE).map((item) => looseRow(view, item, route.sessionId === item.id)),
                      free.length > LOOSE ? ui.box({ px: 4, py: 2 }, [ui.button({ text: t(state.allLoose ? "action.less" : "action.more.sessions"), size: "small", variant: "ghost", onPress: view.Handler(() => {
                          state.allLoose = !state.allLoose;
                          changed.Fire();
                      }) })]) : null,
                  ].filter(Boolean)) : null,
              ].filter(Boolean);
    }

    named(() => ctx.AddPopover({
        id: "projects",
        title: t("list.title"),
        width: 320,
        render: (view) => view.Memo("projects", listVersion(state.width), () => ui.col({ w: 320, fill: "surface-1", border: "border-weak", borderWidth: 1, radius: 10, shadow: "floating" }, [
            ui.col({ key: "projects-popover", w: "full", maxH: Math.max(240, Math.round(height * 0.7)), pad: 6, gap: 10, scrollY: true, role: "list", label: t("list.title") }, listOf(view)),
        ])),
    }));

    // The list of projects stands for the app's Home, which the app can't leave out of its menu. So Automations is drawn
    // over it, and what plugins add below starts where Automations was. Search can't take the place: only the app's own
    // row may open it.
    ctx.AddSlot({
        id: "menu",
        at: "sidebar.section",
        order: -1000,
        render: (view) => {
            changed.Version();
            const isOpen = App.Route().kind === "automations";
            return ui.box({ w: "full", h: 0, mt: -ROW - SIDEBAR.gap }, [
                ui.box({ key: "menu-first", pin: { left: 0, right: 0, top: 1 - 2 * ROW }, h: 28, fill: "bg-weak" }, [
                    entry(view, { key: "menu-automations", icon: "clock", name: t("menu.automations"), command: "automations.open", bright: isOpen, filled: isOpen, run: () => void Commands.Run("automations.open") }),
                ]),
                ui.box({ key: "menu-last", pin: { left: 0, right: 0, top: 1 }, h: 28, fill: "bg-weak" }),
            ]);
        },
    });

    ctx.AddSlot({
        id: "projects",
        at: "sidebar.section",
        order: 100,
        render: (view) => {
            const route = App.Route();
            shell.seen();
            const low = isDeep();
            const space = room();
            const place = -NEW - taken("sidebar.section");
            return view.Memo("projects", `${listVersion(space)}:${place}:${low}`, () => {
                const now = current();
                const alone = fits();
                // The app leaves out of its sum that the menu moves all up, so that is taken off here.
                return ui.box({ w: "full", mt: 3 + ROW, mb: -ROW - SIDEBAR.gap }, [
                    ruler(view),
                    // Below the last row of the other plugins, or the app's own.
                    terminal.row(view, -ROW - (taken("sidebar.section") ? 8 : 10)),
                    // The app goes on with the same draft when its New session is pressed on one that is empty, and tells
                    // nobody. On Home it takes the project last used.
                    alone && state.free && ((route.kind === "draft" && now) || route.kind === "home")
                        ? ui.box({ key: "new-free", pin: { left: 0, right: 0, top: place }, h: 28, radius: 6, role: "button", label: t("action.new"), hover: "surface-hover", onPress: view.Handler(startFree) })
                        : null,
                    // As high as the room there is, the list leaves none to the app's own below it.
                    ui.col({ key: "projects-list", w: "full", ...(alone ? { h: space } : { maxH: Math.max(160, Math.round(space / 2)) }), gap: 10, scrollY: true, role: "list", label: t("list.title") }, low ? [] : [ui.col({ enter: SUDDEN, exit: "none", w: "full", gap: 10 }, listOf(view))]),
                ].filter(Boolean));
            });
        },
    });

    /** @param {number} at */
    function when(at) {
        const past = ago(at, System.Now());
        return past ? I18n.RelativeTime(past[0], past[1]) : t("ago.now");
    }

    /** @param {string} id */
    const isClosed = (id) => closed.Get().includes(id);

    /** A heading that opens and closes what is under it. @param {any} view @param {string} id @param {string} title @param {{ controls?: any[], count?: number, small?: boolean }} [more] */
    const heading = (view, id, title, { controls = [], count = 0, small = false } = {}) => ui.row({ key: `heading-${id}`, w: "full", h: small ? 28 : 32, pr: 4, gap: 4, align: "center" }, [
        ui.row({ key: `head-${id}`, h: 24, pl: 8, pr: 6, gap: 4, radius: 6, align: "center", hoverGroup: true, hover: "surface-hover", role: "button", label: title, onPress: view.Handler(() => toggle(closed, id)) }, [
            small ? ui.text(title, { size: 12, color: "text-weak", role: "heading" }) : ui.text(title, { weight: "medium", color: "text-strong", role: "heading" }),
            isClosed(id) && count ? ui.text(String(count), { size: 12, color: "text-faint" }) : null,
            ui.icon(isClosed(id) ? "chevron-right" : "chevron-down", { size: 14, color: "text-faint", hoverGroupColor: "text-base" }),
        ].filter(Boolean)),
        ui.box({ grow: 1 }),
        ...controls,
    ]);

    /** @param {any} view @param {any} session @param {boolean} selected */
    const sessionRow = (view, session, selected) => {
        const live = Sessions.Get(session.id);
        return ui.row({ key: `session-${session.id}`, w: "full", h: 32, px: 8, gap: 8, radius: 6, align: "center", role: "button", selected, hover: "surface-hover", label: session.title, onPress: view.Handler(() => openSession(session.id)) }, [
            ui.box({ w: 12, h: 12, center: true }, [mark(live ? live.status : undefined)].filter(Boolean)),
            ui.text((live && live.title) || session.title || t("sessions.untitled"), { color: selected ? "text-strong" : "text-base", truncate: true, grow: 1 }),
            ui.text(when(worked(session)), { size: 12, color: "text-weaker", noWrap: true }),
        ]);
    };

    /** @param {any} view @param {any} item @param {any} session */
    const fileRow = (view, item, session) =>
        ui.row({ key: `file-${item.path}`, w: "full", h: 32, px: 8, gap: 8, radius: 6, align: "center", role: "button", label: item.path, help: item.path, hover: "surface-hover", onPress: view.Handler(() => openFile(item, session)) }, [
            ui.icon(`file:${item.name}`, { size: 16 }),
            ui.text(item.name, { color: item.status === "deleted" ? "text-weaker" : "text-base", noWrap: true }),
            ui.text(item.folder, { size: 12, color: "text-weaker", truncate: true, grow: 1 }),
            item.status === "deleted" ? ui.text(t("file.deleted"), { size: 12, color: "text-weaker" }) : null,
            item.added ? ui.text(`+${item.added}`, { size: 12, tabular: true, color: "status-success" }) : null,
            item.removed ? ui.text(`−${item.removed}`, { size: 12, tabular: true, color: "status-danger" }) : null,
        ].filter(Boolean));

    /** @param {any} view @param {any} item @param {any} session @param {string} icon */
    const linkRow = (view, item, session, icon) =>
        ui.row({ key: `link-${item.url}`, w: "full", h: 32, px: 8, gap: 8, radius: 6, align: "center", role: "button", label: item.title, help: item.url, hover: "surface-hover", onPress: view.Handler(() => void Links.Open({ href: item.url, sessionId: session.id })) }, [
            ui.icon(icon, { size: 16, color: "icon-weak" }),
            ui.text(item.title, { color: "text-base", truncate: true, grow: 1 }),
        ]);

    /** @param {any} view @param {any} session */
    function artifacts(view, session) {
        const found = session && state.artifacts[session.id];
        const quiet = (/** @type {string} */ text) => ui.box({ px: 8, py: 6 }, [ui.text(text, { color: "text-weak", wrap: true })]);
        if (!session) return [quiet(t("artifacts.draft"))];
        if (!found) return [ui.box({ px: 8, py: 6 }, [ui.loader({ size: 14 })])];
        if (found.failed) return [quiet(t("artifacts.failed"))];
        const group = (/** @type {string} */ key, /** @type {any[]} */ rows) => (rows.length ? [heading(view, `panel.${key}`, t(`artifacts.${key}`), { count: rows.length, small: true }), ...(isClosed(`panel.${key}`) ? [] : rows)] : []);
        const rows = [
            ...group("published", found.published.map((/** @type {any} */ item) => linkRow(view, item, session, "globe"))),
            ...group("documents", found.documents.map((/** @type {any} */ item) => fileRow(view, item, session))),
            ...group("files", found.files.map((/** @type {any} */ item) => fileRow(view, item, session))),
            ...group("links", found.links.map((/** @type {any} */ item) => linkRow(view, item, session, "arrow-up-right"))),
        ];
        return rows.length ? rows : [quiet(t("artifacts.empty"))];
    }

    /** The project beside its chat. @param {any} view @param {any} project @param {any} session @param {number} h @param {any[]} [controls] */
    function side(view, project, session, h, controls = []) {
        if (!project && session && isLoose(session)) return ui.col({ w: "full", h: "full", px: 12, pt: 8, pb: 12 }, [ui.row({ w: "full", h: 32, pl: 8, align: "center" }, [ui.text(t("artifacts.title"), { weight: "medium", color: "text-strong", role: "heading" })]), ui.col({ key: `artifacts-${session.id}`, w: "full", grow: 1, minH: 0, gap: 2, scrollY: true }, artifacts(view, session))]);
        if (!project) return ui.box({ pad: 16 }, [state.raw ? ui.text(t("sessions.empty"), { color: "text-weak" }) : ui.loader({ size: 14 })]);
        const loaded = state.sessions[project.key];
        const list = loaded ? loaded.list : [];
        const [noSessions, noArtifacts] = [isClosed("panel.sessions"), isClosed("panel.artifacts")];
        const some = !noArtifacts && session && state.artifacts[session.id] && !state.artifacts[session.id].failed;
        return ui.col({ w: "full", h: "full", px: 12, pt: 8, pb: 12 }, [
            ui.row({ w: "full", h: 40, pl: 8, pr: 4, gap: 10, align: "center" }, [
                avatar(project, 22),
                ui.text(project.name, { size: 14, weight: "medium", color: "text-strong", noWrap: true }),
                ui.text(project.directory.replace(/^\/(Users|home)\/[^/]+/, "~"), { size: 12, color: "text-weaker", truncate: true, grow: 1 }),
                small(view, "project-settings", "opencode-projects:settings", t("settings.title"), () => settings.open(project)),
                ui.button({ text: t("action.new"), icon: "plus", size: "small", variant: "neutral", onPress: view.Handler(() => startIn(project)) }),
                ...controls,
            ]),
            repositories(view, project),
            heading(view, "panel.sessions", t("sessions.title"), { count: loaded && loaded.next ? 0 : list.length }),
            // Each takes the room that the other leaves when it is closed.
            noSessions ? null : ui.col({ key: `sessions-${project.key}`, w: "full", ...(noArtifacts ? { shrink: true, minH: 0 } : { maxH: Math.max(96, Math.round((h - 130) * 0.5)) }), gap: 2, scrollY: true, role: "list", label: t("sessions.title") }, !loaded
                ? [ui.box({ px: 8, py: 6 }, [ui.loader({ size: 14 })])]
                : list.length
                  ? [...list.toSorted((a, b) => worked(b) - worked(a)).map((item) => sessionRow(view, item, Boolean(session && session.id === item.id))), loaded.next ? ui.box({ px: 8, py: 4 }, [ui.button({ text: t("action.more.sessions"), size: "small", variant: "ghost", onPress: view.Handler(() => task.spawn(() => loadSessions(project, true))) })]) : null].filter(Boolean)
                  : [ui.box({ px: 8, py: 6 }, [ui.text(t(loaded.failed ? "list.failed" : "sessions.empty"), { color: "text-weak" })])]),
            ui.box({ w: "full", h: 1, my: 10, fill: "border-weak" }),
            heading(view, "panel.artifacts", t("artifacts.title"), { controls: some && (state.artifacts[session.id].files.length || state.artifacts[session.id].documents.length) ? [ui.button({ text: t("action.changes"), size: "small", variant: "ghost", onPress: view.Handler(() => void Commands.Run("review.open")) })] : [] }),
            noArtifacts ? null : ui.col({ key: `artifacts-${session ? session.id : "draft"}`, w: "full", grow: 1, minH: 0, gap: 2, scrollY: true }, artifacts(view, session)),
        ].filter(Boolean));
    }

    named(() => ctx.AddPanel({
        id: PANEL,
        title: t("panel.title"),
        icon: ICON,
        first: true,
        mobile: { title: t("panel.title"), order: 30, kind: "tab" },
        onFocus: () => task.defer(refresh),
        onClose: () => remember(false),
        render: (view, props) => {
            const session = Sessions.Get(props.sessionId);
            if (state.side && !settling && Math.abs(props.width - state.side) > 8) state.side = Math.round(props.width);
            return view.Memo("panel", `${changed.Version()}:${props.sessionId}:${Math.round(props.height)}`, () => {
                const key = session ? keyOf(session) : "";
                if (session && state.reading[session.id]) return reader(view, session, state.reading[session.id]);
                return side(view, all().find((item) => item.key === key), session, props.height);
            });
        },
    }));

    // A chat that has not begun has no side region of the app's.
    ctx.AddSlot({
        id: "draft",
        at: "window.right",
        render: (view) => {
            const route = App.Route();
            changed.Version();
            if (route.kind !== "draft" || !state.beside || Layout.Narrow()) return null;
            return ui.box({ w: half(), h: "full", pb: 8, pr: 8 }, [
                ui.box({ w: "full", h: "full", radius: 10, fill: "bg-base", shadow: "raised", clip: 10 }, [
                    view.Memo("draft", `${changed.Version()}:${route.directory}:${height - terminal.height()}`, () => side(view, current(), null, height - terminal.height() - 16, [
                        small(view, "draft-close", "close", t("action.close"), () => remember(false)),
                    ])),
                ]),
            ]);
        },
    });

    // The app's own shortcut, which would move the sidebar without telling.
    named(() => ctx.AddCommand({ id: "sidebar", title: t("action.sidebar"), bind: "mod+shift+b", follows: "sidebar", hidden: true, editable: true, enabled: () => (changed.Version(), !shell.isTop()), run: shell.toggle }));

    // The app's own shortcut, for a session of no project as well.
    named(() => ctx.AddCommand({ id: "new", title: t("action.new"), follows: "tab.new", hidden: true, editable: true, enabled: () => (changed.Version(), Boolean(state.free)), run: startFree }));

    named(() => ctx.AddCommand({
        id: "open",
        title: t("command.open"),
        group: t("list.title"),
        requiresSession: true,
        run: () => {
            const session = Sessions.Routed();
            if (!session) return;
            remember(true);
            openBeside(session.id, true);
            refresh();
        },
    }));

    const start = App.Route();
    Object.assign(state, { was: start.kind, from: start.directory || "" });
    Server.Connected.Connect((up) => {
        if (up) soon();
    });
    task.spawn(async () => {
        await loadProjects();
        refresh();
        // "5 minutes ago" goes on.
        while (true) {
            await task.wait(60);
            changed.Fire();
        }
    });
});
