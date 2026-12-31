import type { Run } from "./run.ts"

export function makeGit(run: Run) {
  const git = (cwd: string, ...args: string[]) => run(["git", ...args], { cwd })
  const ok = (cwd: string, ...args: string[]) => git(cwd, ...args).then(
    () => true,
    () => false,
  )
  return {
    hasRemote: (cwd: string) => ok(cwd, "remote", "get-url", "origin"),
    async defaultBranch(cwd: string) {
      const ref = await git(cwd, "symbolic-ref", "--short", "refs/remotes/origin/HEAD").catch(() => "")
      if (ref.startsWith("origin/")) return ref.slice("origin/".length)
      for (const name of ["main", "master"]) {
        if (await ok(cwd, "show-ref", "--verify", "--quiet", `refs/remotes/origin/${name}`)) return name
      }
      return git(cwd, "rev-parse", "--abbrev-ref", "HEAD")
    },
    fetch: (cwd: string, ref: string) => git(cwd, "fetch", "--quiet", "origin", ref),
    commit: (cwd: string, ref: string) => git(cwd, "rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`),
    createBranch: (cwd: string, branch: string) => git(cwd, "switch", "--quiet", "--create", branch),
    branch: (cwd: string) => git(cwd, "branch", "--show-current"),
    /** Why removing the worktree would lose work, if it would. */
    async unsaved(cwd: string, published: string) {
      if (await git(cwd, "status", "--porcelain")) return "uncommitted changes"
      const head = await git(cwd, "rev-parse", "HEAD")
      if (head === published || (await ok(cwd, "merge-base", "--is-ancestor", head, published))) return undefined
      return "commits that are not in the merged PR"
    },
  }
}

export type Git = ReturnType<typeof makeGit>
