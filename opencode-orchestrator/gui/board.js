// What the board shows, apart from how it is drawn.

const COLUMNS = ["building", "validating", "in_review", "ready", "done"];

/** @type {Record<string, "neutral" | "accent" | "warning" | "danger" | "success">} */
const VARIANTS = {
    needs_input: "warning", blocked: "warning", failed: "danger", idle: "warning",
    working: "accent", fixing: "accent", reviewing: "accent", final_check: "accent",
    waiting: "neutral", ci_failed: "danger", conflict: "danger", draft: "neutral",
    changes_requested: "warning", commented: "warning", review_pending: "neutral", approved: "success",
    pr_open: "neutral", mergeable: "success", done: "success", merged: "neutral", stopped: "neutral", reviewed: "neutral",
};

const RUNNING = ["working", "fixing", "reviewing", "final_check"];

/** @param {string} status */
const variant = (status) => VARIANTS[status] || "neutral";

/**
 * Every column, also an empty one, so that a card moves and the board doesn't. What needs you comes first in its
 * column, and only the last few finished ones show.
 * @param {any[]} workers
 */
function columns(workers) {
    return COLUMNS.map((column) => {
        const all = workers.filter((worker) => worker.column === column);
        const shown = column === "done" ? all.slice(-10).reverse() : [...all.filter((item) => item.attention), ...all.filter((item) => !item.attention)];
        return { column, count: all.length, workers: shown };
    });
}

/** @param {any} worker */
function actions(worker) {
    const live = worker.column !== "done";
    const running = RUNNING.includes(worker.status) || worker.status === "needs_input";
    return {
        merge: worker.status === "mergeable",
        review: live && worker.kind === "worker" && worker.pr != null && !running,
        // While a PR is under review its worker is idle: there is nothing to stop but the review.
        stop: live && running && !worker.reviewer,
    };
}

/**
 * The worker of an issue: the one at work, or else the last one.
 * @param {any[]} workers @param {number} number
 */
function workerOf(workers, number) {
    const all = workers.filter((worker) => worker.issue === number);
    return all.find((worker) => worker.column !== "done") || all[all.length - 1];
}

/** @param {any} worker */
const canStart = (worker) => !worker || (worker.column === "done" && worker.status !== "merged");

/** Splits `provider/model#variant`. @param {string} [ref] */
function splitModel(ref = "") {
    const [id = "", variant = ""] = ref.split("#");
    return { id, variant };
}

module.exports = { columns, variant, actions, workerOf, canStart, splitModel };
