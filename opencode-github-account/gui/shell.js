/** Where plugins tell each other that one of them has moved the sidebar. */
const MOVED = "sidebar.docked";

/**
 * What the app doesn't tell plugins of its window: whether its tabs are in a sidebar or on top, and whether that
 * sidebar is out. Each plugin finds out by itself, so that none needs another.
 * @param {{ ctx: any, ui: any, task: any, changed: any, onTop?: (isTop: boolean) => void }} deps
 * `onTop` runs as the tabs go to the top of the window and come back.
 */
module.exports = ({ ctx, ui, task, changed, onTop = () => {} }) => {
    const App = ctx.GetService("App");
    const Commands = ctx.GetService("Commands");
    const Contracts = ctx.GetService("Contracts");
    const Layout = ctx.GetService("Layout");
    const System = ctx.GetService("System");
    /** Kept for the next start. */
    const docked = ctx.GetService("Store").Value("sidebar.docked", true);
    let seen = false;
    let top = false;
    /** @type {any} */
    let sign = null;

    /** @param {boolean} now */
    function turn(now) {
        if (now === top) return;
        top = now;
        onTop(now);
        changed.Fire();
    }

    /** The app draws the sidebar's slots only where there is a sidebar. */
    async function look() {
        // Settings may hide it in either layout.
        if (App.Route().kind === "settings") return;
        seen = false;
        changed.Fire();
        await task.wait(0.5);
        if (!seen && App.Route().kind !== "settings") turn(true);
    }
    App.RouteChanged.Connect(() => task.spawn(look));
    task.spawn(look);

    Contracts.RegistryChanged(MOVED).Connect(() => task.defer(() => {
        const last = Contracts.List(MOVED).sort((/** @type {any} */ a, /** @type {any} */ b) => b.at - a.at)[0];
        if (!last || last.docked === docked.Get()) return;
        docked.Set(last.docked);
        changed.Fire();
    }));

    /** In full screen the window has no buttons of the system at its start. */
    function isFull() {
        // Only for plugins with something at the start of the window, which declare that they use it.
        const Windows = ctx.GetService("Windows");
        const own = Windows.ParentBounds();
        const on = own && Windows.Displays().find((/** @type {any} */ item) => own.x === item.x && own.width === item.width && own.y + own.height === item.y + item.height);
        // A window can fill the screen beside the menu bar and the Dock, but not cover them.
        return Boolean(on) && (own.y < on.workY || on.workWidth < on.width || on.workY + on.workHeight < on.y + on.height);
    }

    function toggle() {
        if (top || !Commands.Run("sidebar")) return false;
        const now = !docked.Get();
        docked.Set(now);
        const old = sign;
        sign = Contracts.Register(MOVED, { docked: now, at: System.Now() });
        if (old) old.Withdraw();
        changed.Fire();
        return true;
    }

    return {
        /** To be called where a slot of the sidebar is drawn. */
        seen: () => {
            seen = true;
            if (top) task.defer(() => turn(false));
        },
        isTop: () => top,
        isDocked: () => !top && docked.Get(),
        isFull,
        /** Moves the sidebar, and tells the others. */
        toggle,
        /**
         * Goes over the app's own button for the sidebar, which would move it without telling.
         * @param {any} view @param {number} side The sidebar's width. @param {string} label @param {{ drawn?: boolean, then?: () => void }} [how] `drawn` where the app's is out of sight.
         */
        cover: (view, side, label, { drawn = false, then = () => {} } = {}) => {
            if (App.Platform !== "macos" || top || Layout.Narrow() || App.Route().kind === "settings") return null;
            const isOut = docked.Get();
            return ui.box({
                key: "sidebar-button", pin: { left: isOut ? side - 31 : isFull() ? 18 : 90, top: 18 }, w: 28, h: 28, radius: 6, center: true,
                role: "button", label, help: label, hover: "surface-hover", press: "surface-press", onPress: view.Handler(() => toggle() && then()),
            }, drawn && !isOut ? [ui.icon("sidebar", { size: 16, color: "text-faint" })] : []);
        },
    };
};
