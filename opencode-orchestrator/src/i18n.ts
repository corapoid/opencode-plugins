export type Lang = "en" | "pl"
export const parseLang = (value: unknown): Lang => (typeof value === "string" && value.toLowerCase().startsWith("pl") ? "pl" : "en")

const en = {
  report: (title: string, state: string) => `${title}: ${{ done: "done", blocked: "blocked", waiting: "waiting" }[state] ?? state}`,
  failed: (title: string) => `${title}: failed`,
  silent: (title: string) => `${title}: stopped without a report`,
  stuck: (title: string) => `${title}: stuck`,
  stalled: (title: string) => `${title}: stopped with open problems`,
  review: (pr: number, changes: boolean) => `Review of #${pr}: ${changes ? "changes needed" : "no changes needed"}`,
  feedback: (pr: number) => `Feedback on #${pr}`,
  finalCheck: (pr: number) => `Final check of #${pr}`,
  merged: (pr: number) => `#${pr} merged`,
  closed: (pr: number) => `#${pr} closed`,
  ready: (pr: number) => `#${pr} is ready to merge`,
  followUp: () => "Follow-up",
  remind: () => "Reminder to report",
  started: (id: string, issue: number) => `Started ${id} for issue #${issue}`,
  orchestrate: () => "Hand a goal to the orchestrator, which runs workers for it",
  fleet: () => "Show the workers, their PRs and what needs you",
}
const pl: typeof en = {
  report: (title, state) => `${title}: ${{ done: "gotowe", blocked: "utknął", waiting: "czeka" }[state] ?? state}`,
  failed: (title) => `${title}: błąd`,
  silent: (title) => `${title}: zatrzymał się bez zgłoszenia`,
  stuck: (title) => `${title}: nie daje sobie rady`,
  stalled: (title) => `${title}: zatrzymał się, a problemy zostały`,
  review: (pr, changes) => `Recenzja #${pr}: ${changes ? "potrzebne zmiany" : "bez uwag"}`,
  feedback: (pr) => `Uwagi do #${pr}`,
  finalCheck: (pr) => `Kontrola końcowa #${pr}`,
  merged: (pr) => `#${pr} scalony`,
  closed: (pr) => `#${pr} zamknięty`,
  ready: (pr) => `#${pr} gotowy do scalenia`,
  followUp: () => "Przypomnienie",
  remind: () => "Prośba o zgłoszenie wyniku",
  started: (id, issue) => `${id} pracuje nad zadaniem #${issue}`,
  orchestrate: () => "Przekaż cel orkiestratorowi, który uruchomi do niego workery",
  fleet: () => "Pokaż workery, ich PR-y i to, co czeka na Ciebie",
}
export type Messages = typeof en
export const messages = (lang: Lang): Messages => (lang === "pl" ? pl : en)
