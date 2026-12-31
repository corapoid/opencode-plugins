// What is shown about the limits, apart from how it is drawn.

/** Whether a limit counts for a model. One with a name counts only the models of that name. @param {any} meter @param {string} [model] */
const counts = (meter, model) => !meter.name || meter.name === "Premium" || String(model || "").toLowerCase().includes(meter.name.toLowerCase());

/** The limit the model reaches first. @param {any[]} meters @param {string} [model] */
const tightest = (meters, model) =>
    meters.filter((meter) => meter.percent !== undefined && counts(meter, model)).reduce((/** @type {any} */ top, meter) => (!top || meter.percent > top.percent ? meter : top), null);

/** Where Claude Code turns its own meter yellow and red too. @param {number} percent @returns {"accent" | "warning" | "danger"} */
const toneOf = (percent) => (percent >= 90 ? "danger" : percent >= 75 ? "warning" : "accent");

/** The source a model draws on. @param {any[]} sources @param {string} [provider] */
const sourceOf = (sources, provider) => sources.find((source) => source.providers.includes(provider)) || null;

/**
 * The limits of OpenCode Console, as OpenCode's server answers them, or a problem.
 * @param {any} response @param {number} now
 */
function consoleUsage(response, now) {
    if (!response.ok) return { meters: [], problem: "failed", at: now };
    const data = response.json && response.json.data;
    if (!data || !data.workspace) return { meters: [], problem: "console", at: now };
    const go = data.go || {};
    const meters = [
        ...[["five_hour", go.rolling], ["week", go.weekly], ["month", go.monthly]].filter(([, meter]) => meter).map(([kind, meter]) => ({ kind, percent: meter.percent, resetsAt: meter.resetsAt })),
        ...(data.budgets || []).map((/** @type {any} */ budget) => ({
            kind: "budget",
            used: budget.spent,
            limit: budget.limit,
            unit: "usd",
            percent: budget.limit > 0 ? Math.min(100, (budget.spent / budget.limit) * 100) : 100,
            resetsAt: budget.resetsAt,
        })),
    ];
    return { meters, at: now, ...(data.go ? { plan: "Go" } : {}), ...(meters.length ? {} : { problem: "no_limits" }) };
}

/** "team" reads "Team". @param {string} plan */
const planName = (plan) => plan.replace(/_/g, " ").replace(/^./, (letter) => letter.toUpperCase());

module.exports = { counts, tightest, toneOf, sourceOf, consoleUsage, planName };
