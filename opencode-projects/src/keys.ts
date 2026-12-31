/** What a program in a terminal gets for a key, as xterm sends it. */

export interface Key {
  readonly key: string
  readonly text?: string
  readonly shift?: boolean
  readonly ctrl?: boolean
  readonly alt?: boolean
  readonly meta?: boolean
}
/** The program wants its own form of the arrows, and pasted text marked. */
export interface Modes {
  readonly arrows: boolean
  readonly paste: boolean
}

/** The last byte of the keys that move the cursor. */
const MOVES: Record<string, string> = { ArrowUp: "A", ArrowDown: "B", ArrowRight: "C", ArrowLeft: "D", Home: "H", End: "F" }
const EARLY: Record<string, string> = { F1: "P", F2: "Q", F3: "R", F4: "S" }
const TILDE: Record<string, number> = { Insert: 2, Delete: 3, PageUp: 5, PageDown: 6, F5: 15, F6: 17, F7: 18, F8: 19, F9: 20, F10: 21, F11: 23, F12: 24 }
/** With the command key, as terminals of macOS do: to the ends of the line, and all before the cursor. */
const COMMANDS: Record<string, string> = { ArrowLeft: "\x01", ArrowRight: "\x05", Backspace: "\x15" }
const ESC = "\x1b"

function control(key: string): string {
  if (key === " " || key === "2" || key === "@") return "\0"
  if (/^[a-z]$/i.test(key)) return String.fromCharCode(key.toUpperCase().charCodeAt(0) - 64)
  const at = "[\\]^_".indexOf(key)
  return at >= 0 ? String.fromCharCode(27 + at) : key === "/" || key === "-" ? "\x1f" : key === "?" ? "\x7f" : ""
}

/** "" for a key no program gets. */
export function bytesOf({ key, text, shift, ctrl, alt, meta }: Key, modes: Modes): string {
  if (meta) return COMMANDS[key] ?? ""
  if (key === "Enter") return alt || shift ? `${ESC}\r` : "\r"
  if (key === "Tab") return shift ? `${ESC}[Z` : "\t"
  if (key === "Escape") return ESC
  if (key === "Backspace") return alt ? `${ESC}\x7f` : ctrl ? "\b" : "\x7f"
  const held = 1 + (shift ? 1 : 0) + (alt ? 2 : 0) + (ctrl ? 4 : 0)
  const move = MOVES[key]
  if (move) {
    // Shells know the word before and after by these.
    if (held === 3 && key === "ArrowLeft") return `${ESC}b`
    if (held === 3 && key === "ArrowRight") return `${ESC}f`
    return held > 1 ? `${ESC}[1;${held}${move}` : `${ESC}${modes.arrows ? "O" : "["}${move}`
  }
  if (EARLY[key]) return held > 1 ? `${ESC}[1;${held}${EARLY[key]}` : `${ESC}O${EARLY[key]}`
  if (TILDE[key]) return held > 1 ? `${ESC}[${TILDE[key]};${held}~` : `${ESC}[${TILDE[key]}~`
  if (ctrl) {
    const code = control(key)
    return code && alt ? ESC + code : code
  }
  // With Option the text is already the sign it writes, as ą.
  return text ?? (key.length === 1 ? key : "")
}

/** What a program turned on or off in its output. */
export function modesOf(output: string, modes: Modes): Modes {
  let { arrows, paste } = modes
  for (const [, list, set] of output.matchAll(/\x1b\[\?([\d;]+)([hl])/g))
    for (const mode of list!.split(";")) {
      if (mode === "1") arrows = set === "h"
      if (mode === "2004") paste = set === "h"
    }
  return { arrows, paste }
}

/** Without the end mark in it, which would let the rest of a pasted text run. */
export const pasted = (text: string, modes: Modes): string =>
  modes.paste ? `${ESC}[200~${text.replace(/\x1b\[20[01]~/g, "")}${ESC}[201~` : text.replace(/\r?\n/g, "\r")
