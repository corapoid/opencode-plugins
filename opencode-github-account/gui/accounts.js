// What is shown about the accounts, apart from how it is drawn.

/**
 * The account to show: the active one on github.com, or else on the first host that has one.
 * @param {any[]} accounts
 */
const activeOf = (accounts) => accounts.find((item) => item.active && item.host === "github.com") || accounts.find((item) => item.active);

/** @param {any} account */
const keyOf = (account) => `${account.host}/${account.login}`;

/** A small picture is enough for an avatar. @param {string} url */
const sized = (url) => `${url}${url.includes("?") ? "&" : "?"}s=96`;

/** Hosts are named only where there is more than one. @param {any[]} accounts @param {any} account */
function detail(accounts, account) {
    const several = new Set(accounts.map((item) => item.host)).size > 1;
    return [account.name, several ? account.host : ""].filter(Boolean).join(" · ");
}

/** The variable that decides the account on its host, or an empty text. @param {any[]} accounts @param {any} account */
const fixedBy = (accounts, account) => (accounts.find((item) => item.host === account.host && item.active) || {}).fixedBy || "";

module.exports = { activeOf, keyOf, sized, detail, fixedBy };
