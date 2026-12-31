const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const { isActive, isEnding, isStale, isBusy, units, summary } = require("./model.js");

const RPC = "opencode-aws";
const PAGE = "accounts";
const ICON = "opencode-aws:brand-aws";
/** The mark is wide, so it needs more room than a square one to be read. */
const MARK = 22;
/** The contract of the GitHub account's row at the foot of the sidebar, which has room for buttons. */
const ROW = "opencode-github-account.row";
/** The files are read again this often, in seconds: a login in a terminal counts too. */
const EVERY = 30;
const WIDTH = 440;
/** Lines under a row begin where its name does. */
const INDENT = 18;

module.exports = plugin.defineWindow((ctx) => {
    const Server = ctx.GetService("Server");
    const Popover = ctx.GetService("Popover");
    const Dialog = ctx.GetService("Dialog");
    const Layout = ctx.GetService("Layout");
    const Terminal = ctx.GetService("Terminal");
    const System = ctx.GetService("System");
    const Links = ctx.GetService("Links");
    const Toast = ctx.GetService("Toast");
    const App = ctx.GetService("App");
    const I18n = ctx.GetService("I18n");
    const Contracts = ctx.GetService("Contracts");
    const changed = ctx.CreateSignal();

    /** @param {string} key @param {any} [args] */
    const t = (key, args) => I18n.T(key, args);

    const state = { accounts: /** @type {any[] | null} */ (null), failed: false, checking: false, checked: 0 };

    /** @param {string} method @param {any} [input] */
    async function call(method, input = {}) {
        const send = () => Server.RpcAsync(RPC, method, input, { timeout: 120 });
        let answer = await send();
        // The server is still loading its plugins. Nothing has run then.
        for (let tries = 0; tries < 20 && !answer.ok && JSON.stringify(answer.json || "").includes("rpc.unavailable"); tries++) {
            await task.wait(0.5);
            answer = await send();
        }
        return answer.ok ? ((answer.json || {}).output || answer.json).accounts : null;
    }

    let attempt = 0;
    /** @param {string} [method] @param {any} [input] */
    async function load(method = "list", input) {
        const mine = ++attempt;
        const accounts = await call(method, input);
        if (method !== "list" && !accounts) Toast.Show({ title: t("load.failed"), variant: "error" });
        // What was asked for later knows more.
        if (mine !== attempt) return;
        const before = state.accounts || [];
        state.failed = !accounts;
        if (accounts) state.accounts = accounts;
        for (const item of accounts || []) {
            const old = before.find((other) => other.id === item.id);
            if (old && isBusy(old) && !isBusy(item) && !stopped.has(item.id)) tell(item);
        }
        stopped.clear();
        changed.Fire();
    }
    /** Logins the user stopped, which end without a word. @type {Set<string>} */
    const stopped = new Set();
    const act = (/** @type {string} */ method, /** @type {any} */ account) => task.spawn(() => load(method, { id: account.id }));

    /** @param {any} account */
    function tell(account) {
        // One word for all profiles of a session, from the one that logs in itself.
        if (account.via === "source") return;
        if (account.login) {
            if (!Popover.IsOpen("accounts")) Toast.Show({ title: t("toast.failed", { name: account.id }), description: t(`failure.${account.login.failure}`), variant: "error" });
            return;
        }
        if (!isActive(account, System.Now())) return;
        const toast = Toast.Show({ title: t("toast.done", { name: account.id }), description: account.until ? t("left", { time: span(account.until - System.Now()) }) : undefined, duration: 3 });
        // The app stops a toast's own clock while the window is in the background.
        task.delay(3, () => toast.Dismiss());
    }

    /** @param {number} time */
    const span = (time) => units(time).map(([unit, count]) => t(`unit.${unit}`, { count })).join(" ") || t("unit.less");

    async function check() {
        if (state.checking) return;
        state.checking = true;
        changed.Fire();
        await load("check");
        Object.assign(state, { checking: false, checked: System.Now() });
        changed.Fire();
    }

    /** Has the user's password and codes typed where they belong: into the program that asks for them. @param {any} account */
    async function inTerminal(account) {
        const [program, ...args] = account.command;
        const route = App.Route();
        const id = (route.kind === "session" && route.sessionId) || "";
        const text = [program.split("/").pop(), ...args].map((/** @type {string} */ part) => (/^[\w@%+=:,./-]+$/.test(part) ? part : `'${part.replace(/'/g, "'\\''")}'`)).join(" ");
        act("cancel", account);
        Popover.Close();
        /** @type {any} */
        let shell = null;
        for (let tries = 0; id && Terminal.Available() && !shell && tries < 20; tries++) {
            try {
                // Stays after an error, so that it can be read.
                shell = Terminal.Create({ directory: route.directory || "/", title: account.id, command: "/bin/sh", args: ["-c", `"$0" "$@" || { read _; }`, program, ...args] });
            } catch {
                // The app loads its terminal when it is first needed.
                await task.wait(0.2);
            }
        }
        if (shell) {
            await task.wait(0.3);
            Terminal.Select(id, shell.Id, true);
            await Terminal.OpenAsync(id).catch(() => {});
            // Nothing tells when the program there ends, but a login changes the end of the session.
            const { until } = account;
            for (let tries = 0; tries < 60; tries++) {
                await task.wait(3);
                await load();
                const now = (state.accounts || []).find((item) => item.id === account.id);
                if (!now || (now.until !== until && isActive(now, System.Now()))) return now && tell(now);
            }
            return;
        }
        System.CopyText(text);
        Toast.Info(t("toast.copied"), text);
    }

    /** @param {any} account @param {number} now @returns {{ text: string, color: any }} */
    function status(account, now) {
        if (isActive(account, now)) {
            if (!account.until) return { text: t("state.active"), color: "status-success" };
            return { text: span(account.until - now), color: isEnding(account, now) ? "status-warning" : "status-success" };
        }
        if (account.checked === false) return { text: t("state.refused"), color: "status-danger" };
        if (account.state === "permanent") return { text: t("state.permanent"), color: account.checked ? "status-success" : "text-weak" };
        if (account.state === "unknown") return { text: t("state.unknown"), color: "text-weak" };
        return { text: t(account.state === "none" ? "state.none" : "state.expired"), color: "text-weaker" };
    }

    /** What the account is, or what is wrong with it. @param {any} account @param {number} now */
    function about(account, now) {
        const parts = [account.number, account.role].filter(Boolean);
        if (!parts.length) parts.push(t(`via.${account.via}`));
        if (account.via === "source") parts.push(t("through", { name: account.through }));
        if (isActive(account, now)) {
            if (account.renews) parts.push(t("renews"));
        } else if (account.until && account.state !== "none") parts.push(t("ended", { time: span(now - account.until) }));
        return parts.join(" · ");
    }

    /** @param {any} view @param {any} account @param {string} name @param {string} icon @param {string} label @param {() => void} run */
    const small = (view, account, name, icon, label, run) =>
        ui.box({ key: `aws-${name}-${account.id}`, w: 26, h: 26, radius: 6, center: true, role: "button", label, help: label, hover: "surface-press", press: "surface-press", onPress: view.Handler(run) }, [ui.icon(icon, { size: 14, color: "icon-weak" })]);

    /** @param {any} view @param {any} account @param {number} now */
    function row(view, account, now) {
        const { login } = account;
        const busy = isBusy(account);
        const { text, color } = status(account, now);
        const active = isActive(account, now);
        const stale = isStale(account, now);
        const button = (/** @type {string} */ name, /** @type {() => void} */ run, /** @type {any} */ variant = "neutral") => ui.button({ key: `aws-${name}-${account.id}`, text: t(`action.${name}`), label: t(`action.${name}.label`, { name: account.id }), size: "small", variant, onPress: view.Handler(run) });
        const stop = () => {
            stopped.add(account.id);
            act("cancel", account);
        };
        /** What to do now. */
        const note = busy && login.state === "running" ? (login.number ? t("login.number") : login.approve ? t("login.approve") : account.via === "sso" || login.url ? t("login.browser") : t("login.running")) : busy ? t("login.waiting") : "";
        return ui.col({ key: `aws-${account.id}`, w: "full", px: 10, py: 8, gap: 8, radius: 8, hover: "surface-hover", role: "listitem", label: `${account.id}, ${text}` }, [
            ui.row({ w: "full", gap: 10, align: "center" }, [
                ui.box({ w: 8, h: 8, radius: 4, fill: active ? color : "surface-3", border: active ? undefined : "border-base", borderWidth: active ? 0 : 1 }),
                ui.col({ grow: 1, minW: 0, gap: 1 }, [
                    ui.text(account.id, { weight: "medium", color: "text-strong", truncate: true }),
                    ui.text(note || about(account, now), { size: 12, color: "text-weak", truncate: !note, wrap: Boolean(note) }),
                ]),
                ...(busy
                    ? [login.number ? ui.text(login.number, { size: 20, weight: "medium", color: "text-strong", tabular: true, selectable: true }) : ui.loader({ size: 14 }), small(view, account, "cancel", "close", t("action.cancel"), stop)]
                    : [
                          ui.text(text, { size: 12, tabular: true, color, noWrap: true }),
                          stale ? button("copy", () => act("copy", account)) : null,
                          !account.can ? null : active ? small(view, account, "renew", "opencode-aws:refresh", t("action.renew.label", { name: account.id }), () => act("login", account)) : button("login", () => act("login", account), "neutral"),
                      ].filter(Boolean)),
            ]),
            stale && !busy ? ui.box({ pl: INDENT }, [ui.text(t("copied.ended"), { size: 12, color: "status-warning", wrap: true })]) : null,
            account.lacks && !active ? ui.box({ pl: INDENT }, [ui.text(t("lacks", { program: account.lacks }), { size: 12, color: "text-weaker", wrap: true })]) : null,
            busy && login.url ? ui.row({ pl: INDENT - 8 }, [ui.button({ key: `aws-page-${account.id}`, text: t("action.page"), size: "small", variant: "ghost", onPress: view.Handler(() => void Links.Open({ href: login.url })) })]) : null,
            login && login.state === "failed" ? ui.col({ w: "full", pl: INDENT, gap: 8 }, [
                ui.text(t(`failure.${login.failure}`), { size: 12, color: "status-danger", wrap: true }),
                login.failure === "failed" && login.output ? ui.text(login.output, { mono: true, size: 11, color: "text-weak", wrap: true, selectable: true }) : null,
                ui.row({ gap: 6 }, [account.command && login.failure !== "missing" ? button("terminal", () => task.spawn(() => inTerminal(account)), "primary") : null, button("dismiss", () => act("cancel", account), "ghost")].filter(Boolean)),
            ].filter(Boolean)) : null,
        ].filter(Boolean));
    }

    /** @param {any} view */
    function content(view) {
        const { accounts, failed } = state;
        const now = System.Now();
        if (!accounts) return failed ? ui.col({ pad: 10, gap: 8, align: "start" }, [ui.text(t("load.failed"), { color: "text-weak", wrap: true }), ui.button({ text: t("action.retry"), size: "small", variant: "neutral", onPress: view.Handler(() => task.spawn(() => load())) })]) : ui.box({ pad: 10 }, [ui.loader({ size: 14 })]);
        if (!accounts.length) return ui.box({ pad: 10 }, [ui.text(t("none"), { color: "text-weak", wrap: true })]);
        return ui.col({ w: "full", gap: 2, role: "list", label: t("page.title") }, accounts.map((account) => row(view, account, now)));
    }
    const checkButton = (/** @type {any} */ view) => ui.button({ key: "aws-check", text: t("action.check"), help: t("action.check.help"), size: "small", variant: "ghost", loading: state.checking, onPress: view.Handler(() => task.spawn(check)) });
    const version = () => `${changed.Version()}`;

    ctx.AddPopover({
        id: "accounts",
        title: t("page.title"),
        width: WIDTH,
        render: (view) =>
            view.Memo("accounts", version(), () => {
                const { active } = summary(state.accounts || [], System.Now());
                return ui.col({ w: WIDTH, pad: 6, gap: 4, fill: "surface-1", border: "border-weak", borderWidth: 1, radius: 10, shadow: "floating" }, [
                    ui.row({ w: "full", h: 32, pl: 10, pr: 4, gap: 8, align: "center" }, [
                        ui.text(t("page.title"), { weight: "medium", color: "text-strong", role: "heading" }),
                        ui.text(t("active", { count: active, all: (state.accounts || []).length }), { size: 12, color: "text-weak", grow: 1 }),
                        checkButton(view),
                    ]),
                    ui.col({ key: "aws-list", w: "full", maxH: 460, scrollY: true }, [content(view)]),
                ]);
            }),
    });

    ctx.AddSettingsPage({
        id: PAGE,
        title: t("page.title"),
        description: t("page.description"),
        icon: ICON,
        entries: [{ id: PAGE, title: t("page.title"), description: t("page.description"), keywords: "aws sso saml saml2aws login session sesja konto profil" }],
        render: (view) => view.Memo("page", version(), () => content(view)),
        renderActions: (view) => (changed.Version(), checkButton(view)),
    });

    function button() {
        if (!state.accounts || !state.accounts.length) return null;
        const { active, ending, busy } = summary(state.accounts, System.Now());
        return { label: t(ending ? "item.ending" : "item.active", { count: active }), icon: ICON, size: MARK, busy, count: active };
    }

    // The GitHub account's row at the foot of the sidebar has room for the button. Without that plugin the app places it.
    const place = Contracts.Use(ROW);
    /** @type {any} */
    let guest = null;
    let shown = "";
    function visit() {
        const now = place.Get() ? button() : null;
        const ending = Boolean(now) && summary(state.accounts || [], System.Now()).ending;
        const next = JSON.stringify([now, ending]);
        if (next === shown) return;
        shown = next;
        if (guest) guest.Withdraw();
        guest = now && Contracts.Register(`${ROW}.buttons`, { ...now, id: RPC, tone: ending ? "warning" : "quiet" });
    }
    changed.Connect(visit);

    function toggle() {
        if (!Popover.IsOpen("accounts")) task.spawn(() => load());
        Popover.Toggle({ id: "accounts", anchorKey: `guest-${RPC}`, side: "top", align: "start", gap: 6 });
    }
    let handled = (place.Get() || {}).pressed?.count || 0;
    place.Changed.Connect(() => {
        changed.Fire();
        const { pressed } = place.Get() || {};
        // The count starts anew when the other plugin does.
        if (!pressed) handled = 0;
        else if (pressed.count !== handled) {
            handled = pressed.count;
            if (pressed.id === RPC) toggle();
        }
    });

    ctx.AddTitlebarItem({
        id: "accounts",
        show: () => {
            changed.Version();
            place.Generation();
            return place.Get() ? null : button();
        },
        run: () => Layout.OpenSettings(PAGE),
    });

    ctx.AddCommand({ id: "open", title: t("page.title"), description: t("page.description"), run: () => Layout.OpenSettings(PAGE) });
    ctx.AddCommand({
        id: "login",
        title: t("command.login"),
        keywords: "aws sso saml konto account login",
        run: async () => {
            await load();
            const now = System.Now();
            const some = (state.accounts || []).filter((item) => item.can && item.via !== "source" && !isBusy(item));
            if (!some.length) return Toast.Info(t("none"));
            const picked = await Dialog.SelectAsync({ title: t("command.login"), options: some.map((item) => ({ value: item.id, label: item.id, description: [status(item, now).text, about(item, now)].join(" · ") })) });
            const account = some.find((item) => item.id === picked);
            if (account) act("login", account);
        },
    });

    const refresh = () => task.spawn(() => load());
    Server.OnEvent(`rpc.${RPC}.changed`).Connect(refresh);
    Server.Connected.Connect((up) => {
        if (up) refresh();
    });
    App.VisibilityChanged.Connect((visible) => {
        if (visible) refresh();
    });
    task.spawn(async () => {
        while (true) {
            await load();
            await task.wait(EVERY);
        }
    });
});
