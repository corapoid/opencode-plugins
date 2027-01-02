export type Job = {
  title: string
  body: string
  after: number[]
  paths: string[]
  state: "queued" | "running" | "merged"
  issue?: number
  worker?: string
  pr?: number
  reviewed?: boolean
  note?: string
  session?: string
  retries?: number
  retryAt?: number
  linked?: boolean
}

export function parsePlan(raw: string): Job[] {
  const list = JSON.parse(
    raw
      .trim()
      .replace(/^```(?:json)?\s*/, "")
      .replace(/\s*```$/, ""),
  )
  if (!Array.isArray(list) || !list.length || list.length > 50) throw Error("Expected 1–50 tasks")
  const seen = new Set<string>()
  const jobs: Job[] = list.map((j, i) => {
    if (
      !j ||
      typeof j.title !== "string" ||
      !j.title.trim() ||
      j.title.length > 150 ||
      seen.has(j.title) ||
      typeof j.body !== "string" ||
      !j.body.trim() ||
      j.body.length > 12000 ||
      !Array.isArray(j.after) ||
      j.after.some((n: number) => !Number.isInteger(n) || n < 1 || n > list.length || n === i + 1) ||
      !Array.isArray(j.paths) ||
      !j.paths.length ||
      j.paths.some((p: string) => typeof p !== "string" || !p.trim() || p.includes("..") || p.startsWith("/"))
    )
      throw Error(`Invalid task ${i + 1}`)
    seen.add(j.title)
    return { title: j.title, body: j.body, paths: j.paths, after: j.after, state: "queued" }
  })
  const done = new Set<number>()
  for (let i = 0; i < jobs.length; i++) {
    const next = jobs.findIndex((j, n) => !done.has(n + 1) && j.after.every((dep) => done.has(dep)))
    if (next < 0) throw Error("Dependency cycle")
    done.add(next + 1)
  }
  return jobs
}

export function available(jobs: Job[], slots: number) {
  const active = jobs.filter((j) => j.state === "running")
  const busy = active.filter((j) => j.note !== "Awaiting human approval" && j.note !== "Merge requested").length
  const selected: Job[] = []
  const normalize = (s: string) => s.toLowerCase().replace(/\/+$/, "")
  const paths = active.flatMap((j) => j.paths.map(normalize))
  for (const job of jobs) {
    if (selected.length >= slots || busy + selected.length >= 4) break
    if (job.state !== "queued" || job.after.some((dep) => jobs[dep - 1]?.state !== "merged")) continue
    const next = job.paths.map(normalize)
    if (
      next.some((p) =>
        paths.some(
          (q) =>
            [p, q].some((x) => x === "." || x.includes("*")) ||
            `${p}/`.startsWith(`${q}/`) ||
            `${q}/`.startsWith(`${p}/`),
        ),
      )
    )
      continue
    selected.push(job)
    paths.push(...next)
  }
  return selected
}

export function quality(checks: { name: string; conclusion: string }[]) {
  return (
    checks.every((c) => c.conclusion === "SUCCESS") &&
    [/\btype[- ]?check\b/i, /\bunit\b/i, /\bintegration\b/i, /\b(e2e|playwright)\b/i].every((re) =>
      checks.some((c) => re.test(c.name)),
    )
  )
}
export function safe(files: string[], labels: string[]) {
  return (
    labels.includes("easy-to-undo") &&
    !labels.includes("hard-to-undo") &&
    files.length > 0 &&
    files.length <= 20 &&
    files.every((f) => /^(README\.md|docs\/[\w/-]+\.md)$/.test(f))
  )
}
