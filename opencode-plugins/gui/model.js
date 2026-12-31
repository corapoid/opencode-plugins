/** Readable on a light and on a dark background. */
const COLORS = ["#e5484d", "#e5722c", "#b98a1a", "#3d9a50", "#1f9c9c", "#3b82f6", "#8e62d9", "#d6409f"];

/** Always the same for a name. @param {string} name */
function colorOf(name) {
    let sum = 0;
    for (const letter of name) sum = (sum * 31 + (letter.codePointAt(0) || 0)) % 9973;
    return COLORS[sum % COLORS.length];
}

/** The services with a sign of their own. */
const BRANDS = [["chrome", "brand-chrome"], ["github", "brand-github"], ["gitlab", "brand-gitlab"], ["figma", "brand-figma"], ["slack", "brand-slack"], ["notion", "brand-notion"], ["playwright", "masks-theater"], ["postgres", "database"], ["sql", "database"], ["mongo", "database"], ["docs", "book"], ["context7", "book"]];
/** @param {string} name @param {string} type */
const signOf = (name, type) => (BRANDS.find(([word]) => name.toLowerCase().includes(word)) || ["", type === "remote" ? "world" : type === "local" ? "server" : "plug"])[1];

/** A name to read, as `chrome-devtools` or `docs_v2` is written for programs. @param {string} name */
function readable(name) {
    const text = name.replace(/^opencode[-_.]/, "").replace(/[-_.]+/g, " ").trim() || name;
    return text[0].toUpperCase() + text.slice(1);
}

/** A repository without versions gives a commit. @param {string | undefined} version */
const versionOf = (version) => (/^[0-9a-f]{40}$/.test(version || "") ? String(version).slice(0, 7) : version || "");

/**
 * What the user has, from what this plugin's server part knows of the folders and the configuration, and what runs.
 * @param {any} known @param {any[]} running @param {any[]} servers @param {any[]} skills @param {string} language
 */
function entriesOf(known, running, servers, skills, language) {
    const rest = running.filter((item) => item.source.type !== "builtin");
    /** @type {any[]} */
    const plugins = known.plugins.map((/** @type {any} */ item) => {
        const at = rest.findIndex(({ source }) => source.target === item.target || source.path === item.target || (source.path || "").startsWith(`${item.target}/`));
        const [live] = at < 0 ? [] : rest.splice(at, 1);
        const { source = {}, state = {} } = live || {};
        const words = (item.locales || {})[language.split("-")[0]] || {};
        return {
            ...item, title: words.title || item.title, description: words.description || item.description, kind: "plugin", id: (live && live.id) || item.off || item.name, key: `plugin:${item.target}`, on: !item.off, version: versionOf(source.version) || item.version, features: live ? live.features : null,
            status: item.off ? "off" : !live ? "absent" : state.status === "failed" ? "failed" : "on", error: state.error || "", outdated: Boolean(source.outdated || item.latest), updating: Boolean(source.updating), removable: true,
        };
    });
    // From a project's own configuration, or a program that starts OpenCode.
    for (const live of rest) {
        const { source, state } = live;
        // One that failed may not have told its name.
        const id = live.id || (source.target || source.path || "").split("/").pop();
        if (!id) continue;
        plugins.push({
            kind: "plugin", id, key: `plugin:${id}`, target: source.target || source.path || "", type: source.type, files: [], name: id, title: readable(id), version: versionOf(source.version), description: "", author: "", homepage: "", icon: "",
            on: true, features: live.features, status: state.status === "failed" ? "failed" : "on", error: state.error || "", outdated: Boolean(source.outdated), updating: Boolean(source.updating), removable: false,
        });
    }
    // One that is off and is in no list of the user's can still be switched on again.
    const connectors = servers.map((item) => {
        const own = known.connectors.find((/** @type {any} */ entry) => entry.name === item.name);
        return { kind: "connector", id: item.name, key: `connector:${item.name}`, title: item.title && item.title !== item.name ? item.title : readable(item.name), type: own ? own.type : "", target: own ? own.where : "", description: "", own: Boolean(own), on: item.status.status !== "disabled", status: item.status.status, error: item.status.error || "", removable: false };
    });
    const own = `${known.skillsFolder}/`;
    const abilities = skills.map((item) => {
        const on = !known.skillsOff.includes(item.id);
        const path = item.path || "";
        return { kind: "skill", id: item.id, key: `skill:${item.id}`, title: readable(item.name || item.id), target: path, description: item.description || "", on, status: on ? "on" : "off", error: "", removable: path.startsWith(own) && path.slice(own.length).split("/").length === 2 };
    });
    // Those switched off may be left out by the server.
    for (const id of known.skillsOff) if (!skills.some((item) => item.id === id)) abilities.push({ kind: "skill", id, key: `skill:${id}`, title: readable(id), target: "", description: "", on: false, status: "off", error: "", removable: false });
    const byTitle = (/** @type {any} */ a, /** @type {any} */ b) => a.title.localeCompare(b.title);
    return {
        plugins: plugins.sort(byTitle), connectors: connectors.sort(byTitle), skills: abilities.sort(byTitle),
        builtin: running.filter((item) => item.id && item.source.type === "builtin").map((item) => ({ id: item.id, title: readable(item.id.replace(/^opencode[./]/, "")), on: item.state.status === "active" })).sort(byTitle),
    };
}

/** @param {string} text */
const matcher = (text) => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return (/** @type {any} */ item) => {
        const all = [item.title, item.id, item.description, item.author, item.target].filter(Boolean).join(" ").toLowerCase();
        return words.every((word) => all.includes(word));
    };
};

module.exports = { colorOf, signOf, readable, entriesOf, matcher, versionOf };
