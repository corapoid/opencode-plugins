/** The keys that the terminal of the window takes from the app. What programs get for them is in `src/keys.ts`. */

/** A chord as `ctrl+c` or `shift+Tab`. @param {string} name */
function keyOfChord(name) {
    const parts = name.split("+");
    const key = parts.pop() || "+";
    return { key, text: key.length === 1 && parts.length === 0 ? key : undefined, shift: parts.includes("shift"), ctrl: parts.includes("ctrl"), alt: parts.includes("alt"), meta: parts.includes("cmd") };
}

const NAMED = ["Tab", "Escape", "Enter", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"];
/** The keys that the app would otherwise take, and those that come while the text of the terminal has the keyboard. */
const CHORDS = [
    ...NAMED, "shift+Tab", "shift+Enter", "alt+Backspace", "alt+ArrowLeft", "alt+ArrowRight", "cmd+ArrowLeft", "cmd+ArrowRight", "cmd+Backspace",
    ..."abcdefghijklmnopqrstuvwxyz".split("").map((letter) => `ctrl+${letter}`),
    ..."abcdefghijklmnopqrstuvwxyz0123456789./-_~\"'$!".split(""),
];

module.exports = { keyOfChord, CHORDS };
