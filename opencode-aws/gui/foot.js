const shells = require("./shell.js");

/** Where plugins with something at the foot of the sidebar say so, whichever of them the user has. */
const LINE = "sidebar.foot.line";
const HEIGHT = 32;
/** The app's own space between two plugins' parts there. */
const SPACE = 8;
/** Between two icons of the line. */
const GAP = 4;

/**
 * Where one of the line's items goes. The app puts plugins' parts under each other, so all but the first move up.
 * @param {{ id: string, order: number, width: number, grows: boolean }[]} items @param {string} id
 */
function placeIn(items, id) {
    const line = [...items].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    const at = line.findIndex((item) => item.id === id);
    const taken = (/** @type {typeof line} */ some) => some.reduce((sum, item) => sum + item.width + GAP, 0);
    // Beside one that takes all the room left, the others stand at the end.
    const isEnd = line.some((item) => item.grows);
    return { isFirst: at < 1, isEnd, before: isEnd || at < 0 ? 0 : taken(line.slice(0, at)), after: isEnd ? taken(line.slice(at + 1)) : 0 };
}

/** The sidebar's own padding: at its start, and what is left of its width without it and the one at its end. */
const START = 11;
const PADDING = 14;
const BOTTOM = 10;
/** The app fades in all that is new. This is over before it can be seen, and holds for all inside. */
const SUDDEN = "fade spring:0.001";

/**
 * A plugin's own item at the foot of the sidebar, in one line with those of other plugins that do the same. None of them
 * needs another. Where there is no sidebar, the item is in the titlebar.
 * @param {{ ctx: any, ui: any, task: any, changed: any, id: string, order: number, grows?: boolean, width: () => number, version: () => string, draw: (view: any) => any, titlebar?: (view: any) => any }} item
 * `width` is 0 while there is nothing to show, and `titlebar` draws the item there if it looks different.
 */
function foot({ ctx, ui, task, changed, id, order, grows = false, width, version, draw, titlebar }) {
    const Contracts = ctx.GetService("Contracts");
    /** @type {any} */
    let above = null;
    /** @type {any} */
    let entry = null;
    let told = 0;
    /** @type {any} */
    let layout = null;
    const shell = shells({ ctx, ui, task, changed, onTop: (isTop) => {
        if (above) above.Withdraw();
        // Only then: its mere presence makes the app give the titlebar a row of its own.
        above = isTop ? ctx.AddSlot({
            id: "titlebar",
            at: "titlebar.end",
            // The account is the last one there.
            order: grows ? 100 : order,
            render: (/** @type {any} */ view) => view.Memo("titlebar", [changed.Version(), version()].join(), () => {
                const own = width();
                if (!own) return null;
                return titlebar ? titlebar(view) : ui.row({ w: own, h: 28, align: "center" }, [draw(view)]);
            }),
        }) : null;
        tell();
    } });

    function tell() {
        const now = above ? 0 : width();
        if (now !== told) {
            told = now;
            if (entry) entry.Withdraw();
            entry = now ? Contracts.Register(LINE, { id, order, width: now, grows }) : null;
        }
        // Tells a plugin that fills the sidebar how much is taken. The first one speaks for the line.
        const speaks = told > 0 && placeIn(Contracts.List(LINE), id).isFirst;
        if (speaks === Boolean(layout)) return;
        if (layout) layout.Withdraw();
        layout = speaks ? Contracts.Register("sidebar.layout", { at: "sidebar.footer", height: HEIGHT }) : null;
    }
    changed.Connect(tell);
    Contracts.RegistryChanged(LINE).Connect(() => task.defer(tell));

    /** How wide the sidebar is that another plugin draws down to the window's end, beside a terminal. The app's own ends above it. */
    const lower = () => (Contracts.List("window.layout").find((/** @type {any} */ item) => item.sidebar) || {}).sidebar || 0;

    /** @param {any} view @param {boolean} stacked @param {boolean} [isAway] Keeps its place empty, so that nothing else moves. */
    function item(view, stacked, isAway) {
        const { isFirst, isEnd, before, after } = placeIn(Contracts.List(LINE), id);
        const own = width();
        if (!own) return null;
        // The app gives a slot's outermost element a key of its own, so what a menu opens beside is inside.
        return ui.row({ w: "full", h: HEIGHT, mt: isFirst || !stacked ? 0 : -HEIGHT - SPACE, pl: before, pr: after, align: "center", justify: isEnd ? "end" : "start" }, [
            ...(isAway ? [] : [ui.row({ enter: SUDDEN, exit: "none", ...(grows ? { grow: 1, minW: 0 } : { w: own, h: HEIGHT }) }, [draw(view)])]),
        ]);
    }
    /** @param {any} view */
    const versions = (view) => [changed.Version(), version(), JSON.stringify(placeIn(Contracts.List(LINE), id))].join();

    ctx.AddSlot({
        id: "foot",
        at: "sidebar.footer",
        order,
        render: (/** @type {any} */ view) => {
            shell.seen();
            const isLower = lower() > 0;
            return view.Memo("foot", `${versions(view)}:${isLower}`, () => item(view, true, isLower));
        },
    });
    ctx.AddSlot({
        id: "foot-low",
        at: "window.overlay",
        order: 1000 + order,
        render: (/** @type {any} */ view) => {
            const wide = lower();
            changed.Version();
            // Something is always here, as the app fades in a slot that had nothing.
            return ui.box({ w: "full", h: "full" }, [!wide || shell.isTop() ? null : view.Memo("foot-low", `${versions(view)}:${wide}`, () => ui.box({ enter: SUDDEN, exit: "none", pin: { left: START, bottom: BOTTOM }, w: wide - PADDING, h: HEIGHT }, [item(view, false)].filter(Boolean)))].filter(Boolean));
        },
    });

    return shell;
}

/** An icon with a number. The width is fixed, so that the others know it. @param {{ size: number, count: number }} item */
const widthOf = ({ size, count }) => 16 + size + (count ? 5 + 8 * String(count).length : 0);

module.exports = { foot, placeIn, widthOf, HEIGHT };
