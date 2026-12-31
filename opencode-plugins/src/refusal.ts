export type Code =
  | "address" | "credentials" | "missing" | "nothing" | "unbuilt" | "many" | "too_big" | "broken" | "unreachable" | "timeout" | "no_git"
  | "no_npm" | "dependencies" | "taken" | "expired" | "config" | "unknown"

/** Why something can't be done, as a code the interface has words for. `detail` goes into them. */
export class Refusal extends Error {
  constructor(
    readonly code: Code,
    readonly detail = "",
  ) {
    super(detail ? `${code}: ${detail}` : code)
  }
}
