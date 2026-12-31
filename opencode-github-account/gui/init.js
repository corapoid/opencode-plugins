const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const { activeOf, keyOf, sized, detail, fixedBy } = require("./accounts.js");
const { foot, HEIGHT } = require("./foot.js");

const RPC = "opencode-github-account";

module.exports = plugin.defineWindow((ctx) => {
    const Server = ctx.GetService("Server");
    const Popover = ctx.GetService("Popover");
    const Dialog = ctx.GetService("Dialog");
    const Images = ctx.GetService("Images");
    const Toast = ctx.GetService("Toast");
    const App = ctx.GetService("App");
    const I18n = ctx.GetService("I18n");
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

    const state = { accounts: /** @type {any[] | null} */ (null), error: "", busy: "" };
    const failed = (/** @type {string} */ error) => Toast.Show({ title: t("switch.failed"), description: error, variant: "error" });

    /** @param {string} method @param {any} input */
    async function call(method, input) {
        let answer = await Server.RpcAsync(RPC, method, input);
        // The server is still loading its plugins. Nothing has run then.
        for (let tries = 0; tries < 20 && !answer.ok && JSON.stringify(answer.json || "").includes("rpc.unavailable"); tries++) {
            await task.wait(0.5);
            answer = await Server.RpcAsync(RPC, method, input);
        }
        const json = answer.json || {};
        if (answer.ok) return { accounts: (json.output || json).accounts, error: "" };
        const code = json.data && json.data.code;
        return { accounts: null, error: code && I18n.Has(`error.${code}`) ? t(`error.${code}`) : json.message || answer.error || t("error.silent") };
    }

    let attempt = 0;
    async function load() {
        const mine = ++attempt;
        const { accounts, error } = await call("list", {});
        if (mine !== attempt) return;
        if (accounts) state.accounts = accounts;
        state.error = error;
        changed.Fire();
    }

    /** @param {any} account */
    async function change(account) {
        if (state.busy || account.active) return;
        state.busy = keyOf(account);
        changed.Fire();
        const { accounts, error } = await call("switch", { host: account.host, login: account.login });
        state.busy = "";
        if (accounts) {
            attempt++;
            state.accounts = accounts;
            Popover.Close();
            // The app stops a toast's own clock at times, such as while the window is in the background.
            const toast = Toast.Show({ title: t("switch.done", { login: account.login }), duration: 3 });
            task.delay(3, () => toast.Dismiss());
        } else failed(error);
        changed.Fire();
    }

    /** The picture, or the first letter while there is none. @param {any} account @param {number} size */
    function avatar(account, size) {
        const image = account.avatar ? Images.Load(sized(account.avatar)) : null;
        const shape = { w: size, h: size, radius: size / 2 };
        if (image && Images.State(image).status === "loaded") return ui.image({ ...shape, image, fit: "cover" });
        return ui.row({ ...shape, center: true, fill: "surface-3" }, [ui.text((account.login[0] || "?").toUpperCase(), { size: Math.round(size * 0.5), weight: "medium", color: "text-base" })]);
    }

    /** @param {any} view @param {any} account */
    function row(view, account) {
        const accounts = state.accounts || [];
        const fixed = !account.active && fixedBy(accounts, account);
        const disabled = Boolean(state.busy) || Boolean(fixed);
        const second = account.ok ? detail(accounts, account) : t("account.expired");
        return ui.row({
            key: keyOf(account), w: "full", px: 8, py: 6, gap: 10, align: "center", radius: 6, role: "button", hover: "surface-hover", press: "surface-press",
            label: account.active ? t("account.active.label", { login: account.login }) : t("account.switch.label", { login: account.login }),
            selected: account.active, disabled, opacity: fixed ? 0.5 : 1, onPress: view.Handler(() => task.spawn(() => change(account))),
        }, [
            avatar(account, 28),
            ui.col({ grow: 1, minW: 0, gap: 1 }, [
                ui.text(account.login, { weight: "medium", truncate: true }),
                second ? ui.text(second, { size: 12, color: account.ok ? "text-weak" : "status-warning", truncate: true }) : null,
            ].filter(Boolean)),
            state.busy === keyOf(account) ? ui.loader({ size: 14 }) : account.active ? ui.icon("check", { size: 16, color: "text-base" }) : null,
        ].filter(Boolean));
    }

    named(() => ctx.AddPopover({
        id: "accounts",
        title: t("title"),
        width: 280,
        render: (view) =>
            view.Memo("accounts", `${changed.Version()}:${pictures()}`, () => {
                const accounts = state.accounts || [];
                const fixed = (activeOf(accounts) || {}).fixedBy;
                const note = state.error || (!state.accounts ? t("loading") : fixed ? t("note.fixed", { name: fixed }) : t(accounts.length ? "note.add" : "note.none"));
                return ui.col({ w: "full", pad: 6, gap: 2, fill: "surface-1", border: "border-weak", borderWidth: 1, radius: 10, shadow: "floating" }, [
                    ...accounts.map((account) => row(view, account)),
                    ui.row({ w: "full", px: 8, py: 6 }, [ui.text(note, { size: 12, color: "text-weak", wrap: true, selectable: true })]),
                ]);
            }),
    }));

    /** Changes as the pictures land, which a memo has to know. */
    const pictures = () => (state.accounts || []).map((item) => (item.avatar ? Images.State(Images.Load(sized(item.avatar))).status : "-")).join();

    /** @param {string} anchorKey @param {any} side @param {any} align */
    const toggle = (anchorKey, side, align) => {
        if (!Popover.IsOpen("accounts")) task.spawn(load);
        Popover.Toggle({ id: "accounts", anchorKey, side, align, gap: 6 });
    };

    /** Without GitHub CLI there is nothing to show, but without an account there is something to do. */
    const isShown = () => Boolean(state.accounts || state.error);

    foot({
        ctx, ui, task, changed, id: RPC, order: 10, grows: true,
        // The account takes the room that is left, so this only says that it is there.
        width: () => (isShown() ? 60 : 0),
        version: pictures,
        draw: (view) => {
            const account = activeOf(state.accounts || []);
            return ui.row({
                key: "github-account", grow: 1, minW: 0, h: HEIGHT, px: 8, gap: 8, align: "center", radius: 6, role: "button", hoverGroup: true, hover: "surface-hover", press: "surface-press",
                label: account ? t("button.label", { login: account.login }) : t("title"), onPress: view.Handler(() => toggle("github-account", "top", "start")),
            }, [
                account ? avatar(account, 20) : ui.icon("opencode-github-account:github", { size: 16, color: "text-faint" }),
                ui.text(account ? account.login : t("button.none"), { color: "text-faint", hoverGroupColor: "text-chrome", truncate: true, grow: 1 }),
                account && !account.ok ? ui.badge({ text: t("account.expired.short"), variant: "warning" }) : null,
            ].filter(Boolean));
        },
        titlebar: (view) => {
            const account = activeOf(state.accounts || []);
            if (!account) return null;
            return ui.row({}, [ui.row({
                key: "github-avatar", w: 28, h: 28, center: true, radius: 14, role: "button", hover: "surface-hover", press: "surface-press",
                label: t("button.label", { login: account.login }), help: account.login, onPress: view.Handler(() => toggle("github-avatar", "bottom", "end")),
            }, [avatar(account, 20)])]);
        },
    });

    named(() => ctx.AddCommand({
        id: "switch",
        title: t("command.switch"),
        keywords: "github gh account konto user login avatar",
        run: async () => {
            await load();
            const accounts = state.accounts || [];
            const active = activeOf(accounts);
            if (accounts.length < 2) return Toast.Info(state.error || t(accounts.length ? "note.add" : "note.none"));
            const picked = await Dialog.SelectAsync({
                title: t("command.switch"),
                value: active ? keyOf(active) : undefined,
                options: accounts.map((account) => ({ value: keyOf(account), label: account.login, description: account.ok ? detail(accounts, account) : t("account.expired") })),
            });
            const account = accounts.find((item) => keyOf(item) === picked);
            if (account) await change(account);
        },
    }));

    const refresh = () => task.spawn(load);
    Server.OnEvent(`rpc.${RPC}.changed`).Connect(refresh);
    Server.Connected.Connect((up) => {
        if (up) refresh();
    });
    App.VisibilityChanged.Connect((visible) => {
        if (visible) refresh();
    });
    refresh();
});
