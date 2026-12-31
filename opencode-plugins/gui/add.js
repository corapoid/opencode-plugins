const DIALOG = "add";

/** The dialog that adds a plugin or skills: from where, what is in it, and the user's yes. @param {any} app */
module.exports = ({ ctx, ui, t, named, count, changed, call, tile, line, onAdded, keep }) => {
    const Dialog = ctx.GetService("Dialog");
    const Workspace = ctx.GetService("Workspace");
    const Toast = ctx.GetService("Toast");
    const link = ctx.CreateEditor();
    const state = {
        /** What is under way: `look` or `install`. */
        busy: "",
        refused: "",
        /** What was found, waiting for a yes. */
        found: /** @type {any} */ (null),
        chosen: /** @type {string[]} */ ([]),
        /** Which look the answer belongs to. */
        turn: 0,
    };

    function forget() {
        state.turn++;
        if (state.found) task.spawn(() => call("cancel", { token: state.found.token }));
        Object.assign(state, { busy: "", refused: "", found: null, chosen: [] });
    }

    function open(source = "") {
        forget();
        link.SetText(source);
        changed.Fire();
        void keep(() => new Promise((resolve) => {
            closed = () => resolve(undefined);
            Dialog.Open(DIALOG);
        }));
        if (source) task.spawn(look);
    }
    let closed = () => {};

    function close() {
        forget();
        Dialog.Close(DIALOG);
        closed();
        changed.Fire();
    }

    async function look() {
        const source = link.Text().trim();
        if (!source || state.busy) return;
        const mine = ++state.turn;
        Object.assign(state, { busy: "look", refused: "", found: null });
        changed.Fire();
        const { value, error } = await call("look", { source });
        if (mine !== state.turn) {
            // The dialog was closed meanwhile.
            if (value) await call("cancel", { token: value.token });
            return;
        }
        const chosen = value ? value.skills.filter((/** @type {any} */ item) => !item.taken).map((/** @type {any} */ item) => item.id) : [];
        Object.assign(state, { busy: "", refused: error || "", found: value, chosen });
        changed.Fire();
    }

    async function install() {
        const { found, chosen } = state;
        if (!found || state.busy) return;
        state.busy = "install";
        state.refused = "";
        changed.Fire();
        const { error } = await call("install", { token: found.token, skills: chosen });
        state.busy = "";
        if (error) {
            state.refused = error;
            return changed.Fire();
        }
        state.found = null;
        close();
        Toast.Info(found.kind === "skills" ? count("added.skills", chosen.length) : t("added.plugin", { name: found.title }));
        onAdded(found);
    }

    async function pickFile() {
        const files = await Workspace.PickFileAsync({ title: t("add.file"), extensions: ["zip", "tgz", "gz", "tar"] });
        if (files && files[0]) open(files[0]);
    }
    async function pickFolder() {
        const folder = await Workspace.PickDirectoryAsync({ title: t("add.folder") });
        if (folder) open(folder);
    }

    link.Changed.Connect(() => {
        if (state.refused && !state.busy) state.refused = "";
        changed.Fire();
    });

    /** @param {any} view */
    const asking = (view) => [
        ui.col({ w: "full", px: 16, pt: 4, pb: 4, gap: 10 }, [
            ui.text(t("add.about"), { color: "text-weak", wrap: true }),
            ui.field({ editor: link, w: "full", icon: "link", label: t("add.source"), placeholder: "https://github.com/…", invalid: Boolean(state.refused), readOnly: Boolean(state.busy), onSubmit: view.Handler(() => task.spawn(look)) }),
            state.refused
                ? ui.text(state.refused, { size: 12, color: "status-danger", wrap: true, selectable: true })
                : state.busy ? ui.row({ gap: 8, align: "center" }, [ui.loader({ size: 14 }), ui.text(t("add.looking"), { size: 12, color: "text-weak" })]) : ui.text(t("add.examples"), { size: 12, color: "text-weaker", wrap: true }),
        ]),
        ui.row({ w: "full", px: 16, pt: 8, pb: 16, gap: 8, justify: "end" }, [
            ui.button({ text: t("action.cancel"), variant: "ghost", onPress: view.Handler(close) }),
            ui.button({ text: t("action.next"), variant: "primary", disabled: !link.Text().trim(), loading: state.busy === "look", onPress: view.Handler(() => task.spawn(look)) }),
        ]),
    ];

    /** @param {string} icon @param {string} text @param {string} [color] */
    const fact = (icon, text, color = "icon-weak") =>
        ui.row({ w: "full", gap: 10, align: "start" }, [ui.box({ h: 18, center: true }, [ui.icon(icon, { size: 14, color })]), ui.text(text, { grow: 1, minW: 0, wrap: true, color: color === "icon-weak" ? "text-base" : color })]);

    /** @param {any} view @param {any} found */
    function preview(view, found) {
        const isPlugin = found.kind === "plugin";
        const toggle = (/** @type {string} */ id) => {
            state.chosen = state.chosen.includes(id) ? state.chosen.filter((item) => item !== id) : [...state.chosen, id];
            changed.Fire();
        };
        const facts = [
            ...found.parts.map((/** @type {string} */ part) => fact({ server: "server", window: "monitor", terminal: "terminal" }[part] || "check", t(`part.${part}`))),
            found.dependencies.length ? fact("download", t("add.dependencies", { names: found.dependencies.slice(0, 6).join(", ") + (found.dependencies.length > 6 ? "…" : "") })) : null,
            found.replaces ? fact("refresh", t("add.replaces", { version: found.replaces })) : null,
            isPlugin ? fact("refresh", t(found.updates ? "add.updates" : "add.still")) : null,
            found.old ? fact("warning", t("add.old"), "status-warning") : null,
            found.unused.length ? fact("help", t("add.unused", { names: found.unused.join(", ") })) : null,
        ].filter(Boolean);
        const chosen = state.chosen.length;
        return [
            ui.col({ key: "preview", w: "full", maxH: 460, px: 16, pt: 4, pb: 4, gap: 14, scrollY: true }, [
                ui.row({ w: "full", gap: 12, align: "center" }, [
                    tile({ kind: isPlugin ? "plugin" : "skill", title: found.title, id: found.name, icon: "" }, 40),
                    ui.col({ grow: 1, minW: 0, gap: 2 }, [
                        ui.row({ gap: 8, align: "center" }, [ui.text(found.title, { size: 15, weight: "medium", color: "text-strong", truncate: true }), found.version ? ui.text(found.version, { size: 12, color: "text-weaker", noWrap: true }) : null].filter(Boolean)),
                        ui.text([found.author ? t("by", { name: found.author }) : "", found.from].filter(Boolean).join(" · "), { size: 12, color: "text-weak", truncate: true }),
                    ]),
                ]),
                found.description ? ui.text(found.description, { color: "text-base", wrap: true }) : null,
                facts.length ? ui.col({ w: "full", gap: 8 }, facts) : null,
                isPlugin ? null : ui.col({ w: "full", radius: 8, border: "border-weak", role: "list", label: t("filter.skills") }, found.skills.flatMap((/** @type {any} */ item, /** @type {number} */ at) => [
                    at ? line() : null,
                    ui.box({ key: `skill-${item.id}`, w: "full", px: 12, py: 9, role: "listitem" }, [
                        ui.checkbox({ text: item.taken ? `${item.name} · ${t("add.taken")}` : item.name, description: item.description.slice(0, 160), checked: state.chosen.includes(item.id), onChange: view.Handler(() => toggle(item.id)) }),
                    ]),
                ].filter(Boolean))),
                ui.row({ w: "full", pad: 12, gap: 10, radius: 8, fill: "surface-3", align: "start" }, [
                    ui.box({ h: 18, center: true }, [ui.icon("warning", { size: 14, color: "status-warning" })]),
                    ui.text(t(isPlugin ? "add.trust" : "add.trust.skills"), { grow: 1, minW: 0, size: 12, color: "text-base", wrap: true }),
                ]),
                state.refused ? ui.text(state.refused, { size: 12, color: "status-danger", wrap: true, selectable: true }) : null,
            ].filter(Boolean)),
            ui.row({ w: "full", px: 16, pt: 12, pb: 16, gap: 8, justify: "end" }, [
                ui.button({ text: t("action.back"), variant: "ghost", disabled: Boolean(state.busy), onPress: view.Handler(() => {
                    forget();
                    changed.Fire();
                }) }),
                ui.button({ text: isPlugin ? t(found.replaces ? "action.replace" : "action.add") : count("action.addSkills", chosen), variant: "primary", disabled: !isPlugin && !chosen, loading: state.busy === "install", onPress: view.Handler(() => task.spawn(install)) }),
            ]),
        ];
    }

    named(() => ctx.AddDialog({
        id: DIALOG,
        title: t("add.title"),
        size: "normal",
        onDismiss: () => {
            forget();
            closed();
        },
        render: (/** @type {any} */ view) => view.Memo("add", `${changed.Version()}:${link.Version()}`, () =>
            ui.col({ w: "full" }, [
                ui.dialogHeader({ title: t(state.found ? "add.check" : "add.title"), closeLabel: t("action.close") }),
                ...(state.found ? preview(view, state.found) : asking(view)),
            ])),
    }));

    return { open, pickFile, pickFolder };
};
