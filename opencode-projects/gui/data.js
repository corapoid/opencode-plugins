const { traces, artifactsOf, worked } = require("./model.js");

const PAGE = 100;

/** Reads projects, sessions and what a session made. @param {any} Server */
module.exports = (Server) => {
    const q = Server.EncodeUri;

    /** @param {string} path */
    async function get(path) {
        const answer = await Server.RequestAsync("GET", path, null, { timeout: 60 });
        return answer.ok ? answer.json : null;
    }

    async function projects() {
        const [list, recent] = await Promise.all([get("/api/project"), get("/api/session?parentID=null&archived=false&limit=200")]);
        return list && recent ? { projects: list.data || list, sessions: recent.data } : null;
    }

    /** A page of each of the project's ids. `next` has where those that have more go on. @param {any} project @param {string[]} [next] */
    async function sessions(project, next) {
        const from = next
            ? next.map((cursor) => `cursor=${q(cursor)}`)
            : (project.id ? project.ids.map((/** @type {string} */ id) => `project=${q(id)}`) : [`directory=${q(project.directory)}`]).map((/** @type {string} */ where) => `parentID=null&archived=false&${where}`);
        const pages = await Promise.all(from.map((/** @type {string} */ what) => get(`/api/session?limit=${PAGE}&${what}`)));
        if (pages.some((page) => !page)) return null;
        const more = pages.filter((page) => page.data.length === PAGE && page.cursor && page.cursor.next).map((page) => page.cursor.next);
        const list = pages.flatMap((page) => page.data);
        return { sessions: pages.length > 1 ? list.sort((a, b) => worked(b) - worked(a)) : list, next: more.length ? more : undefined };
    }

    /** What the messages of a session told, and the newest one read. @type {Map<string, { newest: string, files: string[], links: any[] }>} */
    const read = new Map();

    /** Reads the messages that came since the last time. @param {string} id */
    async function trace(id) {
        const before = read.get(id) || { newest: "", files: [], links: [] };
        /** @type {any[]} */
        const fresh = [];
        for (const type of ["assistant", "synthetic"]) {
            let cursor = "";
            for (let pages = 0; pages < 40; pages++) {
                const page = await get(`/api/session/${id}/message?limit=50&type=${type}${cursor ? `&cursor=${q(cursor)}` : "&order=desc"}`);
                if (!page) return null;
                // Ids grow with time. The newest one read may have gone on since, so it is read again.
                const news = page.data.filter((/** @type {any} */ item) => item.id >= before.newest);
                fresh.push(...news);
                cursor = page.cursor && page.cursor.next;
                if (!cursor || news.length < page.data.length || page.data.length < 50) break;
            }
        }
        const found = traces(fresh);
        const newest = fresh.reduce((max, item) => (item.id > max ? item.id : max), before.newest);
        const links = [...before.links, ...found.links.filter((item) => !before.links.some((old) => old.url === item.url))];
        const all = { newest, files: [...new Set([...before.files, ...found.files])], links };
        read.set(id, all);
        return all;
    }

    /** @param {string} id @param {string} directory @param {string} [subpath] */
    async function artifacts(id, directory, subpath) {
        const [first, told, published] = await Promise.all([
            get(`/api/session/${id}/message?limit=1&type=user&order=asc`),
            trace(id),
            // Only there while artifacts are turned on.
            get(`/api/experimental/artifacts?sessionID=${id}&location%5Bdirectory%5D=${q(directory)}`),
        ]);
        if (!first || !told) return null;
        const from = first.data[0];
        const diff = from ? await get(`/api/session/${id}/diff?context=0&from=${from.id}`) : null;
        const list = published && (published.data || published);
        return artifactsOf({ directory, subpath, diff: (diff && diff.data) || [], files: told.files, links: told.links, published: Array.isArray(list) ? list.filter((item) => !item.sessionID || item.sessionID === id) : [] });
    }

    return { projects, sessions, artifacts };
};
