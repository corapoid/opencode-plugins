/** What a file holds, by its extension: those a person looks at rather than edits. */
const DOCUMENTS = new Set("md mdx txt rtf html htm pdf doc docx odt xls xlsx ods csv tsv ppt pptx odp key png jpg jpeg gif webp avif svg bmp ico mp4 mov webm mp3 wav m4a excalidraw drawio mermaid mmd".split(" "));

const base = (/** @type {string} */ path) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;
const extension = (/** @type {string} */ path) => (base(path).match(/\.([^.]+)$/) || ["", ""])[1].toLowerCase();

/**
 * The server's projects with their newest session. Those without any count only under version control: any folder that was ever opened is a project there.
 * @param {any[]} projects @param {any[]} sessions @param {{ pinned: string[], hidden: string[], names?: Record<string, string> }} prefs
 */
function projectsOf(projects, sessions, prefs) {
    /** @type {Map<string, any>} */
    const all = new Map();
    const known = joined(projects);
    // Looking at a session changes its `updated`, which would move its project at every press.
    for (const session of sessions.toSorted((a, b) => worked(b) - worked(a))) {
        if (isLoose(session)) continue;
        const { key, directory, project } = placeOf(session.projectID, session.location.directory, known);
        const found = all.get(key);
        if (!found) all.set(key, { ...entry(key, directory, project), latest: session, at: worked(session) });
    }
    for (const project of new Set(known.values())) if (project.vcs && !all.has(project.id)) all.set(project.id, { ...entry(project.id, project.canonical, project), latest: null, at: project.time.active });
    const rank = (/** @type {any} */ item) => (item.pinned ? 1 : 0);
    const names = prefs.names || {};
    const list = [...all.values()].map((item) => ({ ...item, name: names[item.key] || item.name }));
    return list
        // Clones of one repository, or folders of one name, differ by where they are.
        .map((item) => ({ ...item, hint: list.some((other) => other !== item && other.name === item.name) ? parentOf(item.directory) : "" }))
        .map((item) => ({ ...item, pinned: prefs.pinned.includes(item.key), hidden: prefs.hidden.includes(item.key) }))
        .sort((a, b) => rank(b) - rank(a) || (a.pinned && prefs.pinned.indexOf(a.key) - prefs.pinned.indexOf(b.key)) || b.at - a.at);
}

/** Whether a session is of no project: it has an empty folder of its own. @param {any} session */
const isLoose = (session) => /^scratch-/.test(session.projectID || session.projectId || "") || isScratch(session.directory || session.location.directory);
/** The app knows such folders by this shape too. @param {string} path */
const isScratch = (path) => /[\\/]opencode[\\/]scratch[\\/][0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(path);
const parentOf = (/** @type {string} */ path) => base(path.replace(/[\\/]+$/, "").slice(0, -base(path).length));

/** Sessions of no project, newest first. @param {any[]} sessions */
const loose = (sessions) => sessions.filter(isLoose).sort((a, b) => worked(b) - worked(a));

/** The pinned keys with one of them moved by a place. @param {string[]} pinned @param {string} key @param {number} by */
function moved(pinned, key, by) {
    const at = pinned.indexOf(key);
    const to = at + by;
    if (at < 0 || to < 0 || to >= pinned.length) return pinned;
    const next = pinned.filter((item) => item !== key);
    next.splice(to, 0, key);
    return next;
}

/** When a session last did something. @param {any} session @returns {number} */
const worked = ({ time }) => Math.max(time.created, time.busy || 0, time.idle || 0);

/** @param {string | undefined} projectId @param {string} directory @param {Map<string, any>} known */
function placeOf(projectId, directory, known) {
    const project = projectId ? known.get(projectId) : undefined;
    // The server had one project for every folder without version control once.
    return project && project.id !== "global" && base(project.canonical) !== project.canonical ? { key: project.id, directory: project.canonical, project } : { key: `dir:${directory}`, directory, project: undefined };
}

/**
 * The projects by their ids. The server gives a folder another id once its repository changes and keeps the old one, so
 * those of one folder are the same project here: the one last active, which has all the `ids`.
 * @param {any[]} projects @returns {Map<string, any>}
 */
function joined(projects) {
    /** @type {Map<string, any[]>} */
    const folders = new Map();
    for (const item of projects) folders.set(item.canonical, [...(folders.get(item.canonical) || []), item]);
    const active = (/** @type {any} */ item) => (item.time && item.time.active) || 0;
    return new Map([...folders.values()].flatMap((same) => {
        const last = same.toSorted((a, b) => active(b) - active(a) || Number(Boolean(b.name)) - Number(Boolean(a.name)) || (a.id < b.id ? -1 : 1))[0];
        const main = { ...last, vcs: last.vcs || (same.find((item) => item.vcs) || last).vcs, ids: same.map((item) => item.id) };
        return same.map((item) => /** @type {[string, any]} */ ([item.id, main]));
    }));
}

/** @param {string} key @param {string} directory @param {any} project */
const entry = (key, directory, project) => ({ key, directory, id: project ? project.id : "", ids: project ? project.ids : [], name: (project && project.name) || base(directory), icon: (project && project.icon) || {} });

/** Whether a path is in a folder or is that folder. @param {string} path @param {string} folder */
const within = (path, folder) => path === folder || path.startsWith(folder.replace(/[\\/]*$/, "/"));

/**
 * The project of a folder. A worktree's folder is elsewhere, so a session tells better.
 * @param {any[]} projects @param {string} directory
 */
const projectAt = (projects, directory) => projects.filter((item) => within(directory, item.directory)).sort((a, b) => b.directory.length - a.directory.length)[0];

/** @param {string} path @param {string} root */
const relative = (path, root) => (path !== root && within(path, root) ? path.slice(root.replace(/[\\/]*$/, "/").length) : path);

/** What a page of messages tells of files and links. @param {any[]} messages */
function traces(messages) {
    /** @type {Set<string>} */
    const files = new Set();
    /** @type {Map<string, string>} */
    const links = new Map();
    const look = (/** @type {string} */ text) => {
        for (const [url, repo, kind, number] of String(text).matchAll(/https:\/\/[\w.-]+\/([\w.-]+\/[\w.-]+)\/(?:-\/)?(pull|merge_requests|issues)\/(\d+)/g)) if (!links.has(url)) links.set(url, `${repo} ${kind === "merge_requests" ? "!" : "#"}${number}`);
    };
    for (const message of messages) {
        for (const file of (message.snapshot && message.snapshot.files) || []) files.add(file);
        const saved = message.metadata && message.metadata.path;
        if (message.type === "synthetic" && typeof saved === "string" && message.metadata.jobID) files.add(saved);
        for (const part of message.content || []) {
            if (part.type === "text") look(part.text);
            if (part.type !== "tool" || part.state.status !== "completed") continue;
            const { input, content, metadata } = part.state;
            if ((part.name === "write" || part.name === "edit") && typeof input.path === "string") files.add(input.path);
            if (part.name === "patch") for (const [, file] of String(input.patchText).matchAll(/^\*\*\* (?:Add|Update) File: (.+)$/gm)) files.add(file.trim());
            if (part.name === "image_generate" && metadata && typeof metadata.path === "string") files.add(metadata.path);
            // Only what the agent made: reading a list of issues is no result of its work.
            if (part.name === "shell" && /\b(gh|glab) (pr|mr|issue) create\b/.test(String(input.command))) for (const item of content) if (item.type === "text") look(item.text);
        }
    }
    return { files: [...files], links: [...links].map(([url, title]) => ({ url, title })) };
}

/**
 * Everything a session made, in the order it is shown.
 * @param {{ directory: string, subpath?: string, diff: any[], files: string[], links: any[], published: any[] }} found
 */
function artifactsOf({ directory, subpath, diff, files, links, published }) {
    // Changes are named from the top of the repository, which may be above the session's folder.
    const root = subpath && directory.endsWith(`/${subpath}`) ? directory.slice(0, -subpath.length - 1) : directory;
    /** @type {Map<string, any>} */
    const all = new Map();
    for (const item of diff) {
        const path = relative(`${root}/${item.file}`, directory);
        all.set(path, { path, added: item.additions, removed: item.deletions, status: item.status || "modified" });
    }
    // A file that is in no diff is outside version control, or was put back as it was.
    const changed = new Set(diff.map((item) => item.file));
    for (const file of files) {
        if (changed.has(file)) continue;
        const path = relative(file, directory);
        if (!all.has(path)) all.set(path, { path, loose: true });
    }
    const list = [...all.values()].map((item) => ({ ...item, absolute: item.path.startsWith("/") ? item.path : `${directory}/${item.path}`, name: base(item.path), folder: item.path.slice(0, -base(item.path).length).replace(/[\\/]$/, "") })).sort((a, b) => a.path.localeCompare(b.path));
    const isDocument = (/** @type {any} */ item) => DOCUMENTS.has(extension(item.path));
    return { published, documents: list.filter(isDocument), files: list.filter((item) => !isDocument(item)), links };
}

/** How long ago, as `Intl.RelativeTimeFormat` counts it. @param {number} at @param {number} now @returns {[number, "minute" | "hour" | "day" | "month"] | null} */
function ago(at, now) {
    const minutes = Math.floor((now - at) / 60_000);
    if (minutes < 1) return null;
    if (minutes < 60) return [-minutes, "minute"];
    if (minutes < 1440) return [-Math.floor(minutes / 60), "hour"];
    return minutes < 43_200 ? [-Math.floor(minutes / 1440), "day"] : [-Math.floor(minutes / 43_200), "month"];
}

module.exports = { projectsOf, joined, loose, isLoose, isScratch, moved, worked, placeOf, projectAt, traces, artifactsOf, ago, within, relative, base };
