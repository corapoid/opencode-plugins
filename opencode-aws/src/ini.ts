/** The sections of a file such as `~/.aws/config`, in their order. */
export function parse(text: string): Map<string, Record<string, string>> {
  const sections = new Map<string, Record<string, string>>()
  let section: Record<string, string> | undefined
  for (const line of text.split(/\r?\n/)) {
    const head = /^\s*\[([^\]]+)\]/.exec(line)
    if (head) {
      const name = unquoted(head[1]!.trim())
      sections.set(name, (section = sections.get(name) ?? {}))
      continue
    }
    // An indented line belongs to the setting above it, such as `s3 =`.
    const pair = /^([^\s#;=][^=]*?)\s*=\s*(.*)$/.exec(line)
    if (section && pair) section[pair[1]!.toLowerCase()] = unquoted(pair[2]!.trim())
  }
  return sections
}

const unquoted = (text: string) => /^(["'`]).*\1$/.test(text) && text.length > 1 ? text.slice(1, -1) : text

/** Changes settings of one section and leaves everything else as it is. The section has to be there. */
export function change(text: string, name: string, values: Record<string, string>): string {
  const lines = text.split("\n")
  const isHead = (line: string) => /^\s*\[/.test(line)
  const from = lines.findIndex((line) => unquoted(/^\s*\[([^\]]+)\]/.exec(line)?.[1]?.trim() ?? "") === name)
  if (from < 0) return text
  let to = lines.findIndex((line, index) => index > from && isHead(line))
  if (to < 0) to = lines.length
  while (to > from + 1 && !lines[to - 1]!.trim()) to--
  const body = lines.slice(from + 1, to)
  for (const [key, value] of Object.entries(values)) {
    const at = body.findIndex((line) => /^([^\s#;=][^=]*?)\s*=/.exec(line)?.[1]?.toLowerCase() === key)
    if (at < 0) body.push(`${key} = ${value}`)
    else body[at] = `${key} = ${value}`
  }
  return [...lines.slice(0, from + 1), ...body, ...lines.slice(to)].join("\n")
}
