const RPC = "opencode-projects";
const { ICONS, COLORS, lookOf, find: findIcons } = require("./looks.js");

const DIALOG = "settings";
/** What the server takes. */
const LIMIT = 40_000;
/** Saves this long after the last key, in seconds. */
const PAUSE = 1;

/** A project's repositories and instructions, and the dialog to change them. @param {any} app */
module.exports = ({ ctx, ui, t, named, changed, small, avatar, looks, rename, isPinned, isHidden, togglePinned, toggleHidden, find }) => {
    const Server = ctx.GetService("Server");
    const Dialog = ctx.GetService("Dialog");
    const Toast = ctx.GetService("Toast");
    const Workspace = ctx.GetService("Workspace");
    const System = ctx.GetService("System");
    const I18n = ctx.GetService("I18n");
    const text = ctx.CreateEditor();
    const source = ctx.CreateEditor();
    const note = ctx.CreateEditor();
    const name = ctx.CreateEditor();
    const search = ctx.CreateEditor();

    /** By a project's key. @type {Record<string, { instructions: string, repositories: any[] }>} */
    const infos = {};
    const state = {
        project: /** @type {any} */ (null),
        /** What is under way: a method, or nothing. */
        busy: "",
        failed: false,
        /** Why the last addition was refused. */
        refused: "",
        /** The repository whose description is being written. */
        editing: "",
        page: "general",
        /** The icons to choose from are open. */
        choosing: false,
        saved: false,
    };
    /** Instructions that could not be saved, by a project's key. @type {Record<string, string>} */
    const drafts = {};

    /** @param {any} project @param {string} method @param {any} [input] */
    async function call(project, method, input = {}) {
        // The server looks after the project that has this folder.
        const send = () => Server.RpcAsync(RPC, method, input, { directory: project.directory, timeout: 60 });
        let answer = await send();
        // A folder just opened is still loading its plugins. Nothing has run then.
        for (let tries = 0; tries < 30 && !answer.ok && JSON.stringify(answer.json || "").includes("rpc.unavailable"); tries++) {
            await task.wait(0.5);
            answer = await send();
        }
        if (answer.ok) return { info: (answer.json || {}).output || answer.json };
        const code = ((answer.json || {}).data || {}).code;
        return { error: code && I18n.Has(`error.${code}`) ? t(`error.${code}`) : t("list.failed") };
    }

    /** @type {Record<string, boolean>} */
    const loading = {};
    /** @param {any} project */
    async function load(project) {
        if (loading[project.key]) return;
        loading[project.key] = true;
        const { info } = await call(project, "get");
        delete loading[project.key];
        if (state.project && state.project.key === project.key) state.failed = !info && !infos[project.key];
        if (!info) return changed.Fire();
        take(project, info);
        // A copy tells nobody when it has arrived.
        if (info.repositories.some((/** @type {any} */ item) => item.state === "waiting") && !waiting && ++asked < 60) {
            waiting = true;
            task.delay(3, () => {
                waiting = false;
                task.spawn(() => load(project));
            });
        }
    }
    let waiting = false;
    /** How often it was asked for. An address that can't be read never arrives. */
    let asked = 0;

    /** @param {any} project @param {any} info */
    function take(project, info) {
        const before = infos[project.key];
        infos[project.key] = info;
        // What the user is writing stays.
        if (state.project && state.project.key === project.key && (!before || text.Text() === before.instructions)) {
            const next = drafts[project.key] === undefined ? info.instructions : drafts[project.key];
            if (text.Text() !== next) text.SetText(next);
        }
        changed.Fire();
    }

    /** @param {string} method @param {any} input @param {any} [project] @returns {Promise<string | undefined>} what went wrong */
    async function change(method, input, project = state.project) {
        state.busy = method;
        changed.Fire();
        const { info, error } = await call(project, method, input);
        state.busy = "";
        if (info) take(project, info);
        changed.Fire();
        return error;
    }

    const isDirty = () => Boolean(state.project && infos[state.project.key] && text.Text() !== infos[state.project.key].instructions);

    async function save() {
        const { project } = state;
        if (!project) return;
        const called = name.Text();
        if (called.trim() && called.trim() !== project.name && !(await rename(project, called))) Toast.Error(t("settings.unnamed"));
        if (!isDirty() || state.project !== project) return;
        const written = text.Text();
        drafts[project.key] = written;
        const error = await change("instruct", { instructions: written }, project);
        if (error) return Toast.Error(t("settings.unsaved"), { description: error });
        delete drafts[project.key];
        state.saved = true;
        changed.Fire();
    }

    let typed = 0;
    /** Saves once the user has stopped typing. */
    function soon() {
        const turn = ++typed;
        state.saved = false;
        task.delay(PAUSE, () => {
            if (turn === typed && state.project && Dialog.IsOpen(DIALOG) && text.Text().length <= LIMIT) task.spawn(save);
        });
    }

    /** @param {{ icon?: string, color?: string } | null} next */
    function paint(next) {
        const { [state.project.key]: before, ...rest } = looks.Get();
        looks.Set(next ? { ...rest, [state.project.key]: { ...before, ...next } } : rest);
    }

    async function attach() {
        const wanted = source.Text().trim();
        if (!wanted || state.busy) return;
        asked = 0;
        state.refused = (await change("add", { source: wanted })) || "";
        if (!state.refused) source.SetText("");
        changed.Fire();
    }

    async function pick() {
        const folder = await Workspace.PickDirectoryAsync({ title: t("settings.pick") });
        if (!folder) return;
        source.SetText(folder);
        await attach();
    }

    async function describe() {
        const name = state.editing;
        const error = await change("describe", { name, description: note.Text() });
        if (error) return Toast.Error(error);
        if (state.editing === name) state.editing = "";
        changed.Fire();
    }

    /** @param {any} project */
    function open(project) {
        if (state.project && state.project.key !== project.key) source.SetText("");
        Object.assign(state, { project, failed: false, refused: "", editing: "", page: "general", choosing: false, saved: false });
        name.SetText(project.name);
        search.SetText("");
        const info = infos[project.key];
        text.SetText(drafts[project.key] === undefined ? (info ? info.instructions : "") : drafts[project.key]);
        asked = 0;
        Dialog.Open(DIALOG);
        task.spawn(() => load(project));
        changed.Fire();
    }

    for (const editor of [text, source, note, search]) editor.Changed.Connect(() => changed.Fire());
    for (const editor of [text, name]) editor.Changed.Connect(soon);

    const short = (/** @type {string} */ path) => path.replace(/^\/(Users|home)\/[^/]+/, "~");
    const line = () => ui.box({ w: "full", h: 1, fill: "border-weak" });
    const title = (/** @type {string} */ head, /** @type {string} */ about) =>
        ui.col({ w: "full", gap: 2 }, [ui.text(head, { weight: "medium", color: "text-strong", role: "heading" }), ui.text(about, { size: 12, color: "text-weak", wrap: true })]);

    /** @param {any} item */
    function where(item) {
        if (item.state === "missing") return { text: t("repo.missing", { path: short(item.folder) }), color: "status-danger" };
        if (item.state === "waiting") return { text: t("repo.waiting", { url: item.url }), color: "text-weak" };
        return { text: item.url ? t("repo.copy", { url: item.url }) : short(item.folder), color: "text-weaker" };
    }

    /** @param {any} view @param {any} item */
    const row = (view, item) =>
        ui.col({ key: `repo-${item.name}`, w: "full", px: 12, py: 10, gap: 8, role: "listitem" }, [
            ui.row({ w: "full", gap: 10, align: "center" }, [
                ui.icon("opencode-projects:repo", { size: 16, color: "icon-weak" }),
                ui.col({ grow: 1, minW: 0, gap: 2 }, [
                    ui.text(item.name, { color: "text-strong", truncate: true }),
                    item.description && state.editing !== item.name ? ui.text(item.description, { size: 12, color: "text-base", wrap: true }) : null,
                    ui.text(where(item).text, { size: 12, color: where(item).color, truncate: true }),
                ].filter(Boolean)),
                small(view, `edit-${item.name}`, "opencode-projects:edit", t("repo.describe", { name: item.name }), () => {
                    state.editing = state.editing === item.name ? "" : item.name;
                    note.SetText(item.description || "");
                    changed.Fire();
                    if (state.editing) task.defer(() => note.Focus());
                }),
                small(view, `remove-${item.name}`, "close", t("repo.remove", { name: item.name }), () => task.spawn(async () => {
                    const error = await change("remove", { name: item.name });
                    if (error) Toast.Error(error);
                })),
            ]),
            state.editing === item.name
                ? ui.row({ w: "full", gap: 8, align: "center" }, [
                      ui.box({ grow: 1, minW: 0 }, [ui.field({ editor: note, w: "full", placeholder: t("repo.about"), size: "small", onSubmit: view.Handler(() => task.spawn(describe)) })]),
                      ui.button({ text: t("action.save"), size: "small", variant: "neutral", loading: state.busy === "describe", onPress: view.Handler(() => task.spawn(describe)) }),
                  ])
                : null,
        ].filter(Boolean));

    /** The icons and colors, over the page. @param {any} view @param {any} project */
    function chooser(view, project) {
        const chosen = looks.Get()[project.key];
        const look = lookOf(project, chosen);
        const found = findIcons(search.Text());
        const close = () => {
            state.choosing = false;
            changed.Fire();
        };
        const cell = (/** @type {any} */ item) =>
            ui.box({ key: `icon-${item.name}`, w: 36, h: 34, radius: 6, center: true, role: "button", label: item.words, selected: Boolean(chosen && chosen.icon === item.name), hover: "surface-hover", onPress: view.Handler(() => paint({ icon: item.name })) }, [
                ui.icon(`opencode-projects:${item.name}`, { size: 20, color: look.hex ? ui.hex(look.hex) : "text-base" }),
            ]);
        const dot = (/** @type {string} */ color, /** @type {string | undefined} */ hex) => {
            const isOn = look.color === color;
            return ui.box({ key: `color-${color}`, w: 26, h: 26, radius: 13, center: true, border: isOn ? "text-strong" : "border-weak", borderWidth: isOn ? 2 : 0, role: "button", label: t(`color.${color}`), help: t(`color.${color}`), onPress: view.Handler(() => paint({ color })) }, [
                hex ? ui.box({ w: 18, h: 18, radius: 9, fill: ui.hex(hex) }) : ui.icon("circle-ban-sign", { size: 18, color: "icon-weak" }),
            ]);
        };
        return [
            // Takes the press beside it.
            ui.box({ key: "chooser-around", pin: { left: 0, right: 0, top: 0, bottom: 0 }, raise: true, onPress: view.Handler(close) }),
            ui.col({ key: "chooser", pin: { left: 24, top: 78 }, w: 324, pad: 12, gap: 10, radius: 12, fill: "bg-base", border: "border-weak", shadow: "overlay", raise: true, role: "dialog", label: t("settings.icon"), onPress: view.Handler(() => {}) }, [
                ui.field({ editor: search, w: "full", size: "small", icon: "magnifying-glass", clearable: Boolean(search.Text()), placeholder: t("icons.search") }),
                ui.col({ key: "chooser-icons", w: "full", h: 216, scrollY: true }, [
                    found.length ? ui.row({ w: "full", wrap: true, gap: 1 }, found.map(cell)) : ui.box({ pad: 8 }, [ui.text(t("icons.none"), { color: "text-weak" })]),
                ]),
                line(),
                ui.row({ w: "full", justify: "between", align: "center" }, [dot("none", undefined), ...Object.entries(COLORS).map(([color, hex]) => dot(color, hex))]),
                line(),
                ui.row({}, [ui.button({ text: t("icons.reset"), size: "small", variant: "ghost", disabled: !chosen, onPress: view.Handler(() => paint(null)) })]),
            ]),
        ];
    }

    /** A line of the page: what it is, and the control for it at the end. @param {string} head @param {string} about @param {any} control */
    const setting = (head, about, control) =>
        ui.row({ w: "full", gap: 16, align: "center" }, [
            ui.col({ grow: 1, minW: 0, gap: 2 }, [ui.text(head, { weight: "medium", color: "text-strong" }), ui.text(about, { size: 12, color: "text-weak", wrap: true })]),
            control,
        ]);

    /** @param {any} view @param {any} project */
    const general = (view, project) => {
        const length = text.Text().length;
        return [
            ui.col({ w: "full", gap: 8 }, [
                ui.text(t("settings.name"), { weight: "medium", color: "text-strong", role: "heading" }),
                ui.row({ w: "full", gap: 8, align: "center" }, [
                    ui.box({ key: "choose-icon", w: 36, h: 32, radius: 6, center: true, border: "border-base", role: "button", label: t("settings.icon"), help: t("settings.icon"), hover: "surface-hover", onPress: view.Handler(() => {
                        state.choosing = !state.choosing;
                        changed.Fire();
                    }) }, [avatar(project, 18)]),
                    ui.box({ grow: 1, minW: 0 }, [ui.field({ editor: name, w: "full", label: t("settings.name"), placeholder: project.name, onSubmit: view.Handler(() => task.spawn(save)) })]),
                ]),
            ]),
            ui.col({ w: "full", gap: 8 }, [
                title(t("settings.instructions"), t("settings.instructions.about")),
                ui.col({ key: "instructions", w: "full", h: 226, pad: 2, scrollY: true }, [ui.field({ editor: text, multiline: true, w: "full", minH: 218, invalid: length > LIMIT, label: t("settings.instructions"), placeholder: t("settings.instructions.placeholder") })]),
                ui.row({ w: "full", align: "center" }, [
                    ui.text(state.busy === "instruct" ? t("settings.saving") : length > LIMIT ? t("error.too_long") : state.saved && !isDirty() ? t("settings.saved") : "", { size: 12, color: length > LIMIT ? "status-danger" : "text-weak", grow: 1 }),
                    ui.text(`${I18n.Number(length)} / ${I18n.Number(LIMIT)}`, { size: 12, tabular: true, color: length > LIMIT ? "status-danger" : "text-weaker" }),
                ]),
            ]),
            line(),
            setting(t("settings.pin"), t("settings.pin.about"), ui.switch({ checked: isPinned(project.key), onChange: view.Handler(() => togglePinned(project.key)) })),
            setting(t("settings.hide"), t("settings.hide.about"), ui.button({ text: t(isHidden(project.key) ? "action.show.short" : "action.hide.short"), size: "small", variant: "neutral", onPress: view.Handler(() => toggleHidden(project.key)) })),
        ];
    };

    /** @param {any} view @param {any} project @param {any} info */
    const repositories = (view, project, info) => [
        ui.col({ w: "full", gap: 10 }, [
            title(t("settings.repos"), t("settings.repos.about")),
            ui.col({ w: "full", radius: 8, border: "border-weak", role: "list", label: t("settings.repos") }, [
                ui.row({ key: "repo-own", w: "full", px: 12, py: 10, gap: 10, align: "center", role: "listitem" }, [
                    avatar(project, 16),
                    ui.col({ grow: 1, minW: 0, gap: 2 }, [ui.text(project.name, { color: "text-strong", truncate: true }), ui.text(short(project.directory), { size: 12, color: "text-weaker", truncate: true })]),
                    ui.text(t("repo.own"), { size: 12, color: "text-weak", noWrap: true }),
                ]),
                ...info.repositories.flatMap((/** @type {any} */ item) => [line(), row(view, item)]),
            ]),
            ui.row({ w: "full", gap: 8, align: "center" }, [
                ui.box({ grow: 1, minW: 0 }, [ui.field({ editor: source, w: "full", label: t("settings.source"), placeholder: t("settings.source"), invalid: Boolean(state.refused), onSubmit: view.Handler(() => task.spawn(attach)) })]),
                ui.button({ text: t("action.pick"), variant: "neutral", disabled: Boolean(state.busy), onPress: view.Handler(() => task.spawn(pick)) }),
                ui.button({ text: t("action.attach"), variant: "neutral", disabled: !source.Text().trim(), loading: state.busy === "add", onPress: view.Handler(() => task.spawn(attach)) }),
            ]),
            ui.text(state.refused || t("settings.agent"), { size: 12, color: state.refused ? "status-danger" : "text-weak", wrap: true }),
        ]),
    ];

    /** @param {any} view @param {any} project */
    const advanced = (view, project) => [
        ui.col({ w: "full", gap: 8 }, [
            title(t("settings.folder"), t("settings.folder.about")),
            ui.row({ w: "full", gap: 8, align: "center" }, [
                ui.text(short(project.directory), { mono: true, size: 12, color: "text-base", truncate: true, selectable: true, grow: 1 }),
                ui.button({ text: t("action.copy"), size: "small", variant: "neutral", onPress: view.Handler(() => System.CopyText(project.directory)) }),
                Server.IsLocal() ? ui.button({ text: t("action.reveal"), size: "small", variant: "neutral", onPress: view.Handler(() => System.Reveal(project.directory)) }) : null,
            ].filter(Boolean)),
        ]),
    ];

    const PAGES = ["general", "repos", "advanced"];
    /** @param {any} view */
    const navigation = (view) =>
        ui.col({ w: 208, h: "full", px: 12, pb: 12, gap: 2, role: "navigation", label: t("settings.title") }, PAGES.flatMap((id) => {
            const isOn = state.page === id;
            const link = ui.row({ key: `page-${id}`, w: "full", h: 34, px: 10, gap: 10, radius: 8, align: "center", role: "button", selected: isOn, hover: "surface-hover", label: t(`page.${id}`), onPress: view.Handler(() => {
                Object.assign(state, { page: id, choosing: false });
                task.spawn(save);
                changed.Fire();
            }) }, [ui.icon({ general: "settings-gear", repos: "opencode-projects:repo", advanced: "sliders" }[id], { size: 16, color: isOn ? "icon-strong" : "icon-weak" }), ui.text(t(`page.${id}`), { color: isOn ? "text-strong" : "text-base" })]);
            return id === "advanced" ? [ui.box({ px: 10, py: 6 }, [line()]), link] : [link];
        }));

    named(() => ctx.AddDialog({
        id: DIALOG,
        title: t("settings.title"),
        size: "x-large",
        // Closing keeps what was written.
        onDismiss: () => void task.spawn(save),
        render: (/** @type {any} */ view) => {
            if (!state.project) return null;
            // Its name and look may have changed since it was opened.
            const project = find(state.project.key) || state.project;
            state.project = project;
            const info = infos[project.key];
            return view.Memo("settings", `${changed.Version()}:${text.Version()}:${source.Version()}:${note.Version()}:${name.Version()}:${search.Version()}`, () => {
                const body = info
                    ? state.page === "repos" ? repositories(view, project, info) : state.page === "advanced" ? advanced(view, project) : general(view, project)
                    : state.failed
                      ? [ui.text(t("list.failed"), { color: "text-weak" }), ui.row({}, [ui.button({ text: t("action.retry"), size: "small", variant: "neutral", onPress: view.Handler(() => {
                            state.failed = false;
                            changed.Fire();
                            task.spawn(() => load(project));
                        }) })])]
                      : [ui.loader({ size: 14 })];
                return ui.col({ w: "full", h: "full" }, [
                    ui.dialogHeader({ title: t("settings.title"), closeLabel: t("action.close") }),
                    ui.row({ w: "full", grow: 1, minH: 0, align: "stretch" }, [
                        navigation(view),
                        ui.box({ w: 1, h: "full", fill: "border-weak" }),
                        ui.box({ grow: 1, minW: 0, h: "full" }, [
                            ui.col({ key: `settings-${state.page}`, w: "full", h: "full", px: 24, pt: 8, pb: 24, gap: 20, scrollY: true }, body),
                            ...(state.choosing && info ? chooser(view, project) : []),
                        ]),
                    ]),
                ]);
            });
        },
    }));

    return { open, load, call, info: (/** @type {string} */ key) => infos[key], known: () => Object.keys(infos) };
};
