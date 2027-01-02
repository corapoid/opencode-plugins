import { Refusal } from "./refusal.ts"
import type { CI, Check, Issue, PullRequest, Review, ReviewThread } from "./types.ts"
import type { Run } from "./run.ts"

const FIELDS = `
  number url title state isDraft headRefOid headRefName baseRefName mergeable mergeStateStatus reviewDecision
  author { login }
  commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 100) { nodes {
    __typename
    ... on CheckRun { name conclusion status detailsUrl }
    ... on StatusContext { context state targetUrl }
  } } } } } }
  reviewRequests(first: 100) { pageInfo { hasNextPage } nodes { requestedReviewer { __typename ... on Bot { login } } } }
  reviews(last: 100) { pageInfo { hasPreviousPage } nodes { state author { login __typename } commit { oid } } }
  reviewThreads(first: 100) { pageInfo { hasNextPage } nodes { id isResolved isOutdated path line
    comments(last: 20) { nodes { id body url authorAssociation author { login __typename } } } } }
  latestReviews(first: 50) { nodes { id state body url authorAssociation author { login __typename } } }
`

const BY_BRANCH = `query($owner:String!,$repo:String!,$branch:String!){repository(owner:$owner,name:$repo){
  pullRequests(headRefName:$branch,first:1,orderBy:{field:CREATED_AT,direction:DESC}){nodes{${FIELDS}}}}}`
const BY_NUMBER = `query($owner:String!,$repo:String!,$number:Int!){repository(owner:$owner,name:$repo){
  pullRequest(number:$number){${FIELDS}}}}`

const ISSUE = `number title url state body updatedAt authorAssociation author { login }
  labels(first: 6) { nodes { name } } assignees(first: 3) { nodes { login } } comments { totalCount }`
const ISSUES = `query($owner:String!,$repo:String!,$state:IssueState!,$after:String){repository(owner:$owner,name:$repo){
  issues(first:50,after:$after,states:[$state],orderBy:{field:UPDATED_AT,direction:DESC}){
    totalCount pageInfo{hasNextPage endCursor} nodes{${ISSUE}}}}}`
const ISSUE_BY_NUMBER = `query($owner:String!,$repo:String!,$number:Int!){repository(owner:$owner,name:$repo){issue(number:$number){${ISSUE}}}}`

const FAILED = new Set(["FAILURE", "ERROR", "TIMED_OUT", "STARTUP_FAILURE", "ACTION_REQUIRED"])
const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"])

/** Ends every review this plugin posts, so it is never relayed as someone else's feedback. */
export const REVIEW_MARKER = "<!-- opencode-orchestrator-review -->"

export interface Repo {
  readonly owner: string
  readonly name: string
}

export function parsePullURL(url: string) {
  const match = /^https:\/\/[^/]+\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(url.trim())
  return match ? { owner: match[1]!, name: match[2]!, number: Number(match[3]) } : undefined
}

const isCopilot = (author?: {login?: string; __typename?: string}) =>
  author?.__typename === "Bot" && /^(copilot-pull-request-reviewer|copilot)(\[bot\])?$/i.test(author.login ?? "")

function copilotReview(node: any): PullRequest["copilot"] {
  if (node.reviewRequests?.pageInfo?.hasNextPage) return "blocked"
  if (node.reviewRequests?.nodes?.some((r:any)=>isCopilot(r?.requestedReviewer))) return "waiting"
  const reviews = (node.reviews?.nodes ?? []).filter((r:any)=>isCopilot(r?.author))
  const last = reviews.findLast((r:any)=>r.commit?.oid===node.headRefOid)
  if (last?.state==="PENDING") return "waiting"
  if (last?.state==="CHANGES_REQUESTED") return "blocked"
  if (last?.state==="COMMENTED"||last?.state==="APPROVED") return "complete"
  if (reviews.length) return "request"
  return node.reviews?.pageInfo?.hasPreviousPage ? "blocked" : "absent"
}
export function copilotStatus(pr: PullRequest, required=false) {
  const status=pr.copilot??"absent"
  return required && status==="absent" ? "request" : status
}
export function parsePull(node: any, trustedBots: readonly string[]): PullRequest {
  const author = node.author?.login ?? "ghost"
  const rollup = node.commits?.nodes?.[0]?.commit?.statusCheckRollup
  const contexts: any[] = rollup?.contexts?.nodes ?? []
  const failed: Check[] = contexts
    .filter((item) => FAILED.has(item.conclusion ?? item.state))
    .map((item) => ({ name: item.name ?? item.context, url: item.detailsUrl ?? item.targetUrl ?? undefined }))
  const ci: CI = !rollup
    ? "none"
    : failed.length > 0 || FAILED.has(rollup.state)
      ? "failing"
      : rollup.state === "SUCCESS"
        ? "passing"
        : "pending"
  // On a public repository anyone can comment, and these texts reach an agent with a shell.
  const trusted = (item: any) =>
    item.author?.__typename === "Bot"
      ? trustedBots.includes(item.author.login)
      : TRUSTED.has(item.authorAssociation) && !String(item.body ?? "").includes(REVIEW_MARKER)
  const threads: ReviewThread[] = (node.reviewThreads?.nodes ?? []).flatMap((thread: any) => {
    if (thread.isResolved || thread.isOutdated) return []
    // The worker posts with the PR author's account, so its own replies are not feedback.
    const comments = (thread.comments?.nodes ?? []).filter((item: any) => trusted(item) && item.author?.login !== author)
    if (comments.length === 0) return []
    return [
      {
        id: thread.id,
        path: thread.path ?? undefined,
        line: thread.line ?? undefined,
        url: comments.at(-1).url,
        comments: comments.map((item: any) => ({ id: item.id, author: item.author?.login ?? "ghost", body: item.body })),
      },
    ]
  })
  const changes: Review[] = (node.latestReviews?.nodes ?? [])
    .filter((item: any) => item.state === "CHANGES_REQUESTED" && trusted(item))
    .map((item: any) => ({ id: item.id, author: item.author?.login ?? "ghost", body: item.body ?? "", url: item.url }))
  return {
    copilot: copilotReview(node),
    unresolved: !!node.reviewThreads?.pageInfo?.hasNextPage || !!node.reviewThreads?.nodes?.some((t:any)=>!t.isResolved && !t.isOutdated),
    number: node.number,
    url: node.url,
    title: node.title,
    state: String(node.state).toLowerCase() as PullRequest["state"],
    draft: node.isDraft === true,
    head: node.headRefOid,
    branch: node.headRefName,
    base: node.baseRefName,
    author,
    ci,
    failed,
    mergeable: node.mergeable === "MERGEABLE" ? "yes" : node.mergeable === "CONFLICTING" ? "conflicting" : "unknown",
    mergeState: node.mergeStateStatus ?? "UNKNOWN",
    decision:
      ({ APPROVED: "approved", CHANGES_REQUESTED: "changes_requested", REVIEW_REQUIRED: "review_required" } as const)[
        node.reviewDecision as string
      ] ?? "none",
    threads,
    changes,
  }
}

export function parseIssue(node: any): Issue {
  return {
    number: node.number,
    title: node.title,
    url: node.url,
    state: node.state === "CLOSED" ? "closed" : "open",
    author: node.author?.login ?? "ghost",
    trusted: TRUSTED.has(node.authorAssociation),
    body: node.body ?? "",
    labels: (node.labels?.nodes ?? []).map((item: any) => item.name),
    assignees: (node.assignees?.nodes ?? []).map((item: any) => item.login),
    comments: node.comments?.totalCount ?? 0,
    updatedAt: Date.parse(node.updatedAt) || 0,
  }
}

export interface InlineComment {
  readonly path: string
  readonly line: number
  readonly body: string
}

export function makeGitHub(run: Run, options: { readonly gh: string; readonly trustedBots: readonly string[] }) {
  const gh = (cwd: string, args: readonly string[], stdin?: string) => run([options.gh, ...args], { cwd, stdin })
  const query = async (cwd: string, text: string, fields: Record<string, string | number>) => {
    const args = Object.entries(fields).flatMap(([key, value]) => [typeof value === "number" ? "-F" : "-f", `${key}=${value}`])
    const result = JSON.parse(await gh(cwd, ["api", "graphql", "-f", `query=${text}`, ...args]))
    return result.data?.repository
  }
  return {
    async requestCopilot(cwd:string, url:string) {
      await gh(cwd,["pr","edit",url,"--add-reviewer","@copilot"])
    },
    async repo(cwd: string): Promise<Repo> {
      const data = JSON.parse(await gh(cwd, ["repo", "view", "--json", "owner,name"]).catch((error) => {
        const { message } = error as Error
        if (/no git remotes|none of the git remotes|not a git repository/.test(message)) throw new Refusal("no_repo", message)
        if (/gh auth login|HTTP 401/.test(message)) throw new Refusal("login", message)
        throw error
      }))
      return { owner: data.owner.login, name: data.name }
    },
    async byBranch(cwd: string, repo: Repo, branch: string) {
      const node = (await query(cwd, BY_BRANCH, { owner: repo.owner, repo: repo.name, branch }))?.pullRequests?.nodes?.[0]
      return node ? parsePull(node, options.trustedBots) : undefined
    },
    async byNumber(cwd: string, repo: Repo, number: number) {
      const node = (await query(cwd, BY_NUMBER, { owner: repo.owner, repo: repo.name, number }))?.pullRequest
      return node ? parsePull(node, options.trustedBots) : undefined
    },
    async issues(cwd: string, repo: Repo, state: "open" | "closed", after?: string) {
      const page = (await query(cwd, ISSUES, { owner: repo.owner, repo: repo.name, state: state.toUpperCase(), ...(after ? { after } : {}) }))?.issues
      return {
        total: (page?.totalCount ?? 0) as number,
        issues: ((page?.nodes ?? []) as any[]).map(parseIssue),
        ...(page?.pageInfo?.hasNextPage ? { next: page.pageInfo.endCursor as string } : {}),
      }
    },
    async issue(cwd: string, repo: Repo, number: number) {
      const node = (await query(cwd, ISSUE_BY_NUMBER, { owner: repo.owner, repo: repo.name, number }))?.issue
      return node ? parseIssue(node) : undefined
    },
    checkout: (cwd: string, number: number) => gh(cwd, ["pr", "checkout", String(number)]),
    /** Merges only the commit that was looked at. */
    merge: (cwd: string, pr: PullRequest, method: string) =>
      gh(cwd, ["pr", "merge", pr.url, `--${method}`, "--match-head-commit", pr.head]),
    async review(
      cwd: string,
      repo: Repo,
      input: { number: number; head: string; body: string; comments: readonly InlineComment[] },
    ) {
      const payload = {
        commit_id: input.head,
        // GitHub refuses APPROVE and REQUEST_CHANGES on your own PR, and workers use the user's account.
        event: "COMMENT",
        body: `${input.body}\n\n${REVIEW_MARKER}`,
        comments: input.comments.map((comment) => ({
          path: comment.path,
          line: comment.line,
          side: "RIGHT",
          body: `${comment.body}\n\n${REVIEW_MARKER}`,
        })),
      }
      const path = `repos/${repo.owner}/${repo.name}/pulls/${input.number}/reviews`
      return JSON.parse(await gh(cwd, ["api", path, "--method", "POST", "--input", "-"], JSON.stringify(payload))).html_url as string
    },
  }
}

export type GitHub = ReturnType<typeof makeGitHub>
