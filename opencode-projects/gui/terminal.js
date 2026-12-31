const { keyOfChord, CHORDS } = require("./keys.js");

/** The app moves its pages and sidebar for the terminal this long, in seconds. */
const MOVES = 0.6;
/** After this much of it nothing is seen to move any more. */
const SEEN = 0.4;
/** The space around it, as the app has around its pages. */
const EDGE = 8;

/**
 * One terminal of the whole window, below everything but the sidebar. The app's own ones belong to a session each and go away
 * with it, so these are kept on the server for a session that doesn't exist. The app draws them and takes the mouse.
 * It hands the keyboard only to those of the session on screen, so the keys go to the shell through the server half of
 * the plugin.
 *
 * @param {any} deps `folder` tells where a new one starts, `ask` calls the server half. `side` is
 * the sidebar's width, or 0.
 */
module.exports = ({ ctx, ui, t, named, changed, folder, ask, shell, entry, side }) => {
    const Terminal = ctx.GetService("Terminal");
    const Server = ctx.GetService("Server");
    const Layout = ctx.GetService("Layout");
    const System = ctx.GetService("System");
    const Store = ctx.GetService("Store");
    const Toast = ctx.GetService("Toast");
    const Commands = ctx.GetService("Commands");
    const Contracts = ctx.GetService("Contracts");
    const Composer = ctx.GetService("Composer");

    const OWNER = "ses_opencodeprojectsterminal";
    const ALL = `/api/experimental/session/${OWNER}/terminal`;
    const PTY = "/api/experimental/persistent-pty";
    const KEYS = "projects-terminal-keys";
    /** Has the keyboard while the terminal leaves. The app would give it to the first button of the window, which then stands out. */
    const REST = "projects-terminal-rest";
    const HEAD = 37;
    const LOWEST = 120;
    /**
     * How high the app's own tabs are in its view for narrow windows, which is the only one that shows a terminal of
     * another session as it changes. Its button for a new one starts it in the session on screen, so they are cut off.
     */
    const BAR = 49;

    const open = Store.Value("terminal.open", false);
    const height = Store.Value("terminal.height", 280);
    const chosen = Store.Value("terminal.chosen", "");
    const state = { busy: false, had: false, failed: false, why: "", from: 0, room: 600, wide: 1200, turn: 0 };

    /**
     * The app moves its sidebar up as the terminal comes, with all that is at its foot. So that nothing there moves, what
     * the sidebar holds is drawn over the window from then on, and until the app has moved the sidebar back.
     * The app moves its pages only for what changes as the user presses something, and not for what a timer changes.
     */
    const at = { shown: open.Get(), held: open.Get() };
    function move() {
        const turn = ++state.turn;
        at.shown = open.Get();
        if (at.shown) at.held = true;
        changed.Fire();
        task.delay(MOVES, () => {
            if (turn !== state.turn) return;
            state.turn = 0;
            if (at.held === at.shown) return;
            at.held = at.shown;
            changed.Fire();
        });
    }

    /** The ones the server has. The app forgets those whose shell ended. */
    const list = () => /** @type {{ id: string, title: string, number: number }[]} */ (Terminal.List(OWNER).filter((/** @type {any} */ item) => !item.hidden));
    const active = () => list().find((item) => item.id === chosen.Get()) || list()[0];
    const tall = () => Math.round(Math.max(LOWEST, Math.min(height.Get(), state.room * 0.7)));

    /** Tells other plugins how much is taken below, and how wide the sidebar is that goes on beside it. @type {any} */
    let taken = null;
    let told = "";
    function tell() {
        const now = at.held ? { at: "window.bottom", height: at.shown ? tall() : 0, sidebar: side() } : null;
        if (JSON.stringify(now) === told) return;
        told = JSON.stringify(now);
        if (taken) taken.Withdraw();
        taken = now ? Contracts.Register("window.layout", now) : null;
    }
    changed.Connect(() => task.defer(tell));

    /** The app lists them when one is chosen. @param {string} id */
    const choose = (id) => {
        chosen.Set(id);
        Terminal.Select(OWNER, id, false);
        changed.Fire();
    };

    /** The folder all calls are for. The server loads the plugin for each one, which would hold up the keys. */
    let place = "";
    /** The server half of the plugin. @param {string} method @param {any} input */
    async function call(method, input) {
        place = place || folder();
        const { info, error } = await ask({ directory: place || undefined }, method, input);
        // That folder may be gone.
        if (!info) place = "";
        state.why = error || "";
        return info;
    }

    async function create() {
        const taken = list().map((item) => item.number);
        let number = 1;
        while (taken.includes(number)) number++;
        const program = await call("launch", { folder: folder() });
        if (!program) return "";
        const { ok, json } = await Server.RequestAsync("POST", ALL, { ...program, title: `Terminal ${number}`, size: { cols: 120, rows: 14 } });
        if (!ok) return "";
        learn([json.data]);
        choose(json.data.id);
        return json.data.id;
    }

    /** Those the server runs, or nothing if it doesn't answer. */
    async function runs() {
        const { ok, json } = await Server.RequestAsync("GET", ALL);
        return ok ? json.data.filter((/** @type {any} */ item) => item.status === "running") : undefined;
    }

    /** The app shows none any more: the last shell ended, or the server was away for a moment. */
    async function recover() {
        state.busy = true;
        let running = await runs();
        for (let tries = 0; !running && tries < 30; tries++) {
            await task.wait(1);
            running = await runs();
        }
        state.busy = false;
        if (!open.Get() || active()) return;
        if (running && !running.length) toggle();
        else await prepare(false);
    }

    /** Has one to show. @param {boolean} asked By the user just now, who wants to type in it. */
    async function prepare(asked) {
        if (state.busy) return;
        state.busy = true;
        const running = ((await runs()) || []).filter((/** @type {any} */ item) => !ending.has(item.id));
        learn(running);
        const known = running.find((/** @type {any} */ item) => item.id === chosen.Get()) || running[0];
        if (known) choose(known.id);
        state.failed = !known && !(await create());
        state.busy = false;
        changed.Fire();
        // Not before it is there.
        if (asked) task.delay(0.1, focus);
    }

    // ---- The keyboard

    /** How the server half knows a terminal, by its id. @type {Map<string, string>} */
    const names = new Map();
    /** @param {any[]} items */
    function learn(items) {
        for (const item of items) names.set(item.id, String(item.args[item.args.length - 1] || "").split("/").pop() || "");
    }

    /** What was typed while the last keys were on their way. @type {any[]} */
    let waits = [];
    let sending = false;
    /** One after the other, so that they arrive in order. */
    async function send() {
        if (sending) return;
        sending = true;
        while (waits.length) {
            const { id } = waits[0];
            const now = waits.filter((item) => item.id === id);
            waits = waits.filter((item) => item.id !== id);
            await call("type", { name: names.get(id) || "", input: JSON.stringify(now.map((item) => item.input)) });
        }
        sending = false;
    }

    /** @param {any} input */
    function type(input) {
        const now = active();
        if (!now) return;
        waits.push({ id: now.id, input });
        task.spawn(send);
    }

    const paste = async () => {
        const text = await System.ClipboardTextAsync();
        if (text) type({ paste: text });
    };

    /** @param {any} event */
    function press(event) {
        const letter = String(event.key).toLowerCase();
        if (event.meta && letter === "v") return void task.spawn(paste);
        // The app tells nobody what is selected, but its menu copies it.
        if (event.meta && letter === "c") return void Toast.Info(t("terminal.copy"));
        const { key, text, shift, ctrl, alt, meta } = event;
        type({ key, text, shift, ctrl, alt, meta });
    }

    const focus = () => void task.delay(0.05, () => Layout.Focus(KEYS));

    // ---- What shows

    function toggle() {
        open.Set(!open.Get());
        state.had = false;
        move();
        if (open.Get()) task.spawn(() => prepare(true));
        else {
            // The app ends all movement as the chat gets the keyboard. A page over the window leaves then.
            const turn = state.turn;
            task.defer(() => Layout.Focus(REST));
            task.delay(SEEN, () => {
                if (turn === state.turn && !Contracts.List("sidebar.page").length) Composer.Focus();
            });
        }
        tell();
        changed.Fire();
    }

    /** Those about to end, which are not shown again. @type {Set<string>} */
    const ending = new Set();
    /** @param {string} id */
    async function close(id) {
        const others = list().filter((item) => item.id !== id);
        // The app moves nothing after the answer, and ends all movement as it hears that the shell is gone.
        if (!others.length && open.Get()) {
            ending.add(id);
            toggle();
            await task.wait(SEEN);
        }
        await Server.RequestAsync("DELETE", `${PTY}/${id}`);
        if (!others.length) return;
        if (chosen.Get() === id) choose(others[others.length - 1].id);
        focus();
    }

    const COMMAND = "opencode-projects.terminal";
    named(() => ctx.AddCommand({ id: "terminal", title: t("terminal.toggle"), section: "terminal", bind: "mod+shift+j", editable: true, run: toggle }));

    const label = () => t(open.Get() ? "terminal.hide" : "terminal.show");
    const pressed = (/** @type {any} */ view) => view.Handler(toggle);

    /** Its row in the menu. @param {any} view @param {number} top */
    const row = (view, top) => {
        const shown = open.Get();
        return ui.box({ key: "terminal-place", pin: { left: 0, right: 0, top }, h: 28 }, [
            entry(view, { key: "terminal-row", icon: "terminal", name: t("terminal.title"), help: label(), command: COMMAND, bright: shown, run: toggle }),
        ]);
    };

    ctx.AddSlot({
        id: "terminal",
        at: "session.header",
        order: 1000,
        render: (/** @type {any} */ view) => {
            const shown = open.Get();
            changed.Version();
            // Tabs on top have it in the titlebar.
            if (shell.isTop()) return null;
            return ui.box({ key: "terminal-button", w: 28, h: 28, radius: 6, center: true, role: "button", label: label(), help: label(), fill: shown ? "surface-press" : undefined, hover: "surface-hover", press: "surface-press", onPress: pressed(view) }, [
                ui.icon("terminal", { size: 16, color: shown ? "text-strong" : "icon-weak" }),
            ]);
        },
    });

    const small = (/** @type {any} */ view, /** @type {string} */ key, /** @type {string} */ icon, /** @type {string} */ name, /** @type {() => void} */ run) =>
        ui.box({ key, w: 24, h: 24, radius: 5, center: true, role: "button", label: name, help: name, hover: "surface-hover", press: "surface-press", onPress: view.Handler(run) }, [ui.icon(icon, { size: 14, color: "icon-weak" })]);

    ctx.AddSlot({
        id: "terminal-dock",
        at: "window.bottom",
        render: (/** @type {any} */ view) => {
            changed.Version();
            if (!at.shown) return null;
            const high = tall();
            const items = list();
            const now = active();
            if (now) state.had = true;
            else if (state.had && !state.busy) {
                state.had = false;
                task.spawn(recover);
            }
            const tab = (/** @type {{ id: string, title: string, number: number }} */ item) => {
                const name = item.title || t("terminal.numbered", { number: item.number || 1 });
                const selected = now && item.id === now.id;
                return ui.row({ key: `terminal-tab-${item.id}`, h: 26, maxW: 220, pl: 8, pr: 4, gap: 6, radius: 6, align: "center", role: "tab", selected, label: name, fill: selected ? "surface-press" : undefined, hover: "surface-hover", onPress: view.Handler(() => {
                    choose(item.id);
                    focus();
                }) }, [
                    ui.icon("terminal", { size: 14, color: selected ? "text-strong" : "icon-weak" }),
                    ui.text(name, { size: 12, color: selected ? "text-strong" : "text-faint", truncate: true }),
                    small(view, `terminal-close-${item.id}`, "close", t("terminal.close"), () => task.spawn(() => close(item.id))),
                ]);
            };
            const left = side() + EDGE;
            const inner = high - EDGE - HEAD;
            // Beside the sidebar there is nothing here, and what the sidebar holds is drawn over it.
            return ui.box({ w: "full", h: high }, [ui.frame({ key: "terminal-dock", pin: { left, top: 0 }, w: state.wide - left - EDGE, h: high - EDGE, fill: "bg-base", radius: 10, shadow: "raised", clip: 10, keys: ["cmd+v", "cmd+c", ...CHORDS], onKey: view.Handler((/** @type {any} */ event) => {
                press(keyOfChord(event.keyName));
                Layout.Focus(KEYS);
            }) }, [
                ui.row({ w: "full", h: HEAD, px: 8, gap: 4, align: "center" }, [
                    ui.row({ gap: 4, align: "center", role: "tablist", label: t("terminal.title"), scrollX: true }, items.map(tab)),
                    ui.box({ grow: 1 }),
                    small(view, "terminal-new", "plus", t("terminal.new"), () => task.spawn(async () => {
                        if (await create()) focus();
                    })),
                    small(view, "terminal-hide", "chevron-down", t("terminal.hide"), toggle),
                ]),
                now
                    ? ui.box({ key: "terminal-screen", w: "full", h: inner, clip: true }, [ui.col({ pin: { left: 0, right: 0, top: -BAR }, h: inner + BAR }, [ui.terminalSurface({ narrow: true, sessionId: OWNER })])])
                    : ui.box({ w: "full", h: inner, center: true }, [state.failed ? ui.text(state.why || t("terminal.failed"), { color: "text-faint" }) : ui.loader({ size: 14 })]),
                ui.box({ pin: { left: -12, top: HEAD }, w: 1, h: 1 }, [ui.surface({ key: KEYS, w: 1, h: 1, label: t("terminal.title"), onKeyDown: view.Handler(press) })]),
                ui.box({ key: "terminal-edge", pin: { left: 0, right: 0, top: 0 }, h: 5, cursor: "row-resize", onDrag: view.Handler((/** @type {any} */ event) => {
                    if (event.phase === "down") state.from = tall();
                    else height.Set(Math.round(Math.max(LOWEST, state.from - (event.dy || 0))));
                    tell();
                    changed.Fire();
                }) }),
            ])]);
        },
    });

    if (open.Get()) task.spawn(() => prepare(false));
    tell();

    return {
        row,
        toggle,
        label,
        isOpen: () => open.Get(),
        /** Belongs over the window, always: the app fades in all there when something like this is added. @param {any} view */
        rest: (view) => ui.box({ key: "terminal-rest", pin: { left: -12, top: 0 }, w: 1, h: 1 }, [ui.surface({ key: REST, w: 1, h: 1, label: t("terminal.title"), onKeyDown: view.Handler(() => {}) })]),
        /** What the sidebar holds is drawn over the window. */
        isHeld: () => at.held,
        isMoving: () => state.turn > 0,
        /** What it takes from the height of the window. */
        height: () => (at.shown ? tall() : 0),
        /** @param {number} wide @param {number} high The window's size. */
        fit: (wide, high) => {
            Object.assign(state, { wide, room: high });
            task.defer(tell);
        },
    };
};
