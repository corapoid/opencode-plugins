export function parse(text: string, errors?: unknown[], options?: object): any
export function modify(text: string, path: (string | number)[], value: unknown, options: object): unknown[]
export function applyEdits(text: string, edits: unknown[]): string
