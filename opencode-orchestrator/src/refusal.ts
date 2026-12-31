/** A reason the board can say in the user's language: it has `error.<code>` in its catalogs. The message is for agents. */
export class Refusal extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly params: Readonly<Record<string, string | number>> = {},
  ) {
    super(message)
  }
}
