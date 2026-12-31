/** A session that ends sooner than this is worth a warning, in milliseconds. */
const SOON = 15 * 60_000;

/** @param {any} account @param {number} now */
const isActive = (account, now) => (account.state === "active" && (!account.until || account.until > now)) || (account.state === "unknown" && account.checked === true);

/** Ends soon, and nothing prolongs it. @param {any} account @param {number} now */
const isEnding = (account, now) => isActive(account, now) && Boolean(account.until) && !account.renews && account.until - now < SOON;

/** The keys other programs use have ended, though the session goes on. @param {any} account @param {number} now */
const isStale = (account, now) => isActive(account, now) && Boolean(account.copied) && account.copied <= now;

const isBusy = (/** @type {any} */ account) => Boolean(account.login) && account.login.state !== "failed";

/**
 * Splits a time into at most two units, the larger first: `[["d", 2], ["h", 3]]`.
 * @param {number} span In milliseconds. @returns {[string, number][]}
 */
function units(span) {
    const minutes = Math.floor(Math.max(0, span) / 60_000);
    if (minutes < 1) return [];
    const [days, hours, rest] = [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60];
    /** @type {[string, number][]} */
    const all = days ? [["d", days], ["h", hours]] : [["h", hours], ["m", rest]];
    return all.filter(([, count]) => count);
}

/** Sessions, not profiles: several may share one. @param {any[]} accounts @param {number} now */
function summary(accounts, now) {
    const active = accounts.filter((item) => isActive(item, now));
    return { active: active.length, ending: active.some((item) => isEnding(item, now)), busy: accounts.some(isBusy) };
}

module.exports = { SOON, isActive, isEnding, isStale, isBusy, units, summary };
