const shells = require("./shell.js");

/**
 * A page where the app shows Automations. The app has no such place for plugins, so the page is drawn over the one
 * that is open, and leaves as soon as the user goes anywhere.
 *
 * @param {any} deps `key` is the page's own, for the keyboard. `changed` fires when the page or the sidebar changes.
 * A `bare` page draws its title itself. `icon` and `order` are for its button in the titlebar, where tabs are on top.
 */
module.exports = ({ ctx, ui, task, changed, title, key, toggleLabel, icon, order, openPage, badge = () => 0, bare = false }) => {
    const App = ctx.GetService("App");
    const Commands = ctx.GetService("Commands");
    const Composer = ctx.GetService("Composer");
    const Contracts = ctx.GetService("Contracts");
    const Layout = ctx.GetService("Layout");
    const Tabs = ctx.GetService("Tabs");

    /** The app's own measures: the sidebar's padding beside its rows, the space around the page, and the titlebar with tabs. */
    const SIDE = 14;
    const EDGE = 8;
    const TITLEBAR = 44;
    /** The ruler starts this far into the row, so that it has fewer lines. */
    const SKIP = 100;
    /** The app fades in all that is new. This is over before it can be seen, and holds for all inside. */
    const SUDDEN = "fade spring:0.001";

    const state = { open: false, row: 0, asking: 0, leaving: false };

    /** Its button in the titlebar. The mere presence of one gives the titlebar a row of its own beside a sidebar. @type {any} */
    let button = null;
    const shell = shells({ ctx, ui, task, changed, onTop: (isTop) => {
        if (button) button.Withdraw();
        button = isTop ? ctx.AddSlot({
            id: "titlebar", at: "titlebar.end", order,
            render: (/** @type {any} */ view) => view.Memo("titlebar", `${changed.Version()}`, () => {
                const color = state.open ? "text-strong" : "icon-weak";
                return ui.row({}, [ui.row({
                    key: `${key}-button`, minW: 32, h: 28, px: 8, gap: 4, center: true, radius: 6, role: "button", label: title(), help: title(), fill: state.open ? "surface-press" : undefined,
                    hover: "surface-hover", press: "surface-press", onPress: view.Handler(() => openPage()),
                }, [ui.icon(icon, { size: 16, color }), badge() ? ui.text(String(badge()), { size: 12, weight: "medium", color: "text-interactive" }) : null].filter(Boolean))]);
            }),
        }) : null;
    } });

    /** Tells other plugins with such a page that this one is open. @type {any} */
    let sign = null;

    const isOpen = () => state.open;

    function close() {
        if (!state.open) return;
        state.open = false;
        if (sign) sign.Withdraw();
        sign = null;
        changed.Fire();
    }
    // Only the last one opened stays.
    Contracts.RegistryChanged("sidebar.page").Connect(() => task.defer(() => {
        const last = Contracts.List("sidebar.page").pop();
        if (last && last.key !== key) close();
    }));

    /** False where there is no place for it, and nothing opens. */
    function open() {
        if (App.Platform !== "macos" || (!state.row && !shell.isTop()) || Layout.Narrow()) return false;
        state.open = true;
        sign = Contracts.Register("sidebar.page", { key });
        leaveApps();
        changed.Fire();
        focus();
        return true;
    }

    /** The app marks its own page as the open one, and goes nowhere when it is chosen again. So it goes back to what was before. */
    function leaveApps() {
        const isApps = () => ["automations", "home"].includes(App.Route().kind);
        if (!isApps()) return;
        state.leaving = true;
        state.asking++;
        Commands.Run("back");
        task.delay(0.1, () => {
            const tabs = Tabs.List();
            if (state.open && isApps() && tabs.length) Tabs.Focus(tabs[tabs.length - 1].id);
            task.delay(0.4, () => {
                state.leaving = false;
                state.asking--;
                focus();
            });
        });
    }

    /** Takes the keyboard from the composer, which takes it back when the user presses the session under the page. */
    function focus() {
        task.delay(0.05, () => state.open && Layout.Focus(key));
    }

    /** Keeps the page while a dialog asks: closing one hands the keyboard to the composer. @param {() => Promise<any>} question */
    async function keep(question) {
        state.asking++;
        try {
            return await question();
        } finally {
            focus();
            task.delay(0.4, () => state.asking--);
        }
    }

    App.RouteChanged.Connect(() => {
        if (!state.leaving) close();
    });
    Composer.FocusChanged.Connect((/** @type {boolean} */ focused) => {
        if (focused && !state.asking) close();
    });

    /** False leaves the shortcut to the app. */
    function toggleSidebar() {
        const moved = shell.toggle();
        if (moved && state.open) focus();
        return moved;
    }

    /** Tells the width of the sidebar's row it is in: a square as wide as the rest of the row, with a line for each point. @param {any} view */
    function ruler(view) {
        return ui.box({ key: "ruler", pin: { left: SKIP, right: 0, top: 0 }, opacity: 0 }, [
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
    }

    /** @param {any} view @param {any} props @param {string} version @param {() => any} body */
    function render(view, props, version, body) {
        changed.Version();
        const cover = state.row ? shell.cover(view, state.row + SIDE, toggleLabel(), { drawn: state.open, then: focus }) : null;
        // Something is always here, as the app fades in a slot that had nothing.
        if (!state.open) return ui.box({ w: "full", h: "full" }, [cover].filter(Boolean));
        const isTop = shell.isTop();
        const docked = shell.isDocked();
        const side = state.row + SIDE;
        const left = (docked ? side : 0) + EDGE;
        const top = isTop ? TITLEBAR : EDGE;
        const { width } = props;
        // Other plugins tell what they show below the window's content, as a terminal.
        const height = Contracts.List("window.layout").reduce((/** @type {number} */ rest, /** @type {any} */ item) => (item.at === "window.bottom" ? rest - item.height : rest), props.height);
        return ui.box({ w: "full", h: "full" }, [
            ui.frame({
                key, enter: SUDDEN, exit: "none", pin: { left, top }, w: width - left - EDGE, h: height - top - EDGE,
                fill: "bg-base", radius: 10, shadow: "raised", clip: 10, focusable: true, role: "region", label: title(),
                // Takes the presses on its empty parts, which would reach the page under it.
                onPress: view.Handler(() => {}),
            }, [
                view.Memo("page", `${version}:${docked}:${isTop}`, () => ui.col({ w: "full", h: "full" }, [
                    ui.row({ w: "full", h: 48, pl: docked || isTop ? 20 : shell.isFull() ? 46 : 118, pr: 20, align: "center" }, bare ? [] : [ui.text(title(), { weight: "medium", role: "heading" })]),
                    body(),
                ])),
            ]),
            cover,
        ].filter(Boolean));
    }

    return { isOpen, open, close, keep, toggleSidebar, ruler, render, seen: shell.seen, watch: () => (changed.Version(), state.row > 0 && !shell.isTop()), version: () => `${changed.Version()}` };
};
