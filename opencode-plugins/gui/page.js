/**
 * A page beside the sidebar, where the app shows Automations. The app has no such place for plugins, so the page
 * is drawn over the one that is open, and leaves as soon as the user goes anywhere.
 *
 * @param {any} deps `key` is the page's own, for the keyboard. `changed` fires when the page or the sidebar's width changes.
 * A `bare` page draws its title itself.
 */
module.exports = ({ ui, task, App, Commands, Composer, Contracts, Layout, changed, title, key, toggleLabel, bare = false }) => {
    /** The app's own measures: the sidebar's padding beside its rows, and the space around the page. */
    const SIDE = 14;
    const EDGE = 8;
    /** The ruler starts this far into the row, so that it has fewer lines. */
    const SKIP = 100;

    /** `docked` is whether the sidebar is out. The app doesn't say, but a press on a row of it does. */
    const state = { open: false, docked: true, row: 0, asking: 0 };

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
        if (App.Platform !== "macos" || !state.row || Layout.Narrow()) return false;
        Object.assign(state, { open: true, docked: true });
        sign = Contracts.Register("sidebar.page", { key });
        changed.Fire();
        focus();
        return true;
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

    App.RouteChanged.Connect(close);
    Composer.FocusChanged.Connect((/** @type {boolean} */ focused) => {
        if (focused && !state.asking) close();
    });

    function toggleSidebar() {
        if (!Commands.Run("sidebar")) return;
        state.docked = !state.docked;
        changed.Fire();
        focus();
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
        if (!state.open) return null;
        const side = state.row + SIDE;
        const left = (state.docked ? side : 0) + EDGE;
        const { width } = props;
        // Other plugins tell what they show below the window's content, as a terminal.
        const height = Contracts.List("window.layout").reduce((/** @type {number} */ rest, /** @type {any} */ item) => (item.at === "window.bottom" ? rest - item.height : rest), props.height);
        return ui.box({ w: "full", h: "full" }, [
            ui.frame({
                key, pin: { left, top: EDGE }, w: width - left - EDGE, h: height - 2 * EDGE,
                fill: "bg-base", radius: 10, shadow: "raised", clip: 10, focusable: true, role: "region", label: title,
                // Takes the presses on its empty parts, which would reach the page under it.
                onPress: view.Handler(() => {}),
            }, [
                view.Memo("page", `${version}:${state.docked}`, () => ui.col({ w: "full", h: "full" }, [
                    ui.row({ w: "full", h: 48, pl: state.docked ? 20 : 118, pr: 20, align: "center" }, bare ? [] : [ui.text(title, { weight: "medium", role: "heading" })]),
                    body(),
                ])),
            ]),
            // Over the app's own button, which would move the sidebar without telling.
            ui.box({
                key: "sidebar-button", pin: { left: state.docked ? side - 31 : 90, top: 18 }, w: 28, h: 28, radius: 6, center: true,
                role: "button", label: toggleLabel(), help: toggleLabel(), hover: "surface-hover", press: "surface-press",
                onPress: view.Handler(toggleSidebar),
            }, state.docked ? [] : [ui.icon("sidebar", { size: 16, color: "text-faint" })]),
        ]);
    }

    return { isOpen, open, close, keep, toggleSidebar, ruler, render, watch: () => (changed.Version(), state.open), version: () => `${changed.Version()}` };
};
