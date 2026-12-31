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

/**
 * A plugin's own item at the foot of the sidebar, in one line with those of other plugins that do the same. None of them
 * needs another. Where there is no sidebar, the item is in the titlebar.
 * @param {{ ctx: any, ui: any, task: any, changed: any, id: string, order: number, grows?: boolean, width: () => number, version: () => string, draw: (view: any) => any, titlebar: () => any }} item
 * `width` is 0 while there is nothing to show, and `titlebar` adds the item there.
 */
function foot({ ctx, ui, task, changed, id, order, grows = false, width, version, draw, titlebar }) {
    const App = ctx.GetService("App");
    const Contracts = ctx.GetService("Contracts");
    let seen = false;
    /** @type {any} */
    let above = null;
    /** @type {any} */
    let entry = null;
    let told = 0;
    /** @type {any} */
    let layout = null;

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

    ctx.AddSlot({
        id: "foot",
        at: "sidebar.footer",
        order,
        render: (/** @type {any} */ view) => {
            seen = true;
            if (above) task.defer(leave);
            const { isFirst, isEnd, before, after } = placeIn(Contracts.List(LINE), id);
            return view.Memo("foot", [changed.Version(), version(), isFirst, isEnd, before, after].join(), () => {
                const own = width();
                if (!own) return null;
                // The app gives a slot's outermost element a key of its own, so what a menu opens beside is inside.
                return ui.row({ w: "full", h: HEIGHT, mt: isFirst ? 0 : -HEIGHT - SPACE, pl: before, pr: after, align: "center", justify: isEnd ? "end" : "start" }, [
                    grows ? ui.row({ grow: 1, minW: 0 }, [draw(view)]) : ui.row({ w: own, h: HEIGHT }, [draw(view)]),
                ]);
            });
        },
    });

    function leave() {
        if (above) above.Withdraw();
        above = null;
        tell();
    }

    /** The app doesn't say where its tabs are, but it draws the sidebar's slot only while the sidebar shows. */
    async function look() {
        // Settings hide the sidebar in either layout.
        if (App.Route().kind === "settings") return;
        seen = false;
        changed.Fire();
        await task.wait(0.5);
        if (seen || above || App.Route().kind === "settings") return;
        // Only then: its mere presence makes the app give the titlebar a row of its own.
        above = titlebar();
        tell();
    }
    App.RouteChanged.Connect(() => task.spawn(look));
    task.spawn(look);
}

/** An icon with a number. The width is fixed, so that the others know it. @param {{ size: number, count: number }} item */
const widthOf = ({ size, count }) => 16 + size + (count ? 5 + 8 * String(count).length : 0);

module.exports = { foot, placeIn, widthOf, HEIGHT };
