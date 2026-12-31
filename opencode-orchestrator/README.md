# opencode-orchestrator

> [!WARNING]
> **Experimental.** This plugin starts agents that change code, push branches and open pull requests on their own. Its behavior, options and saved data may change between versions. Try it on a repository where that is fine.

An agent orchestrator for [OpenCode](https://github.com/anomalyco/opencode), modelled on [agent-orchestrator](https://github.com/OrchestratorInc/agent-orchestrator). You give it a goal, and it splits the goal into tasks and starts workers. Each works in a separate git worktree, on its own branch, and ends with a pull request.

## What it does

- **The orchestrator** plans and hands out work. It doesn't edit files, commit or push changes itself.
- **Workers** report that they are done, waiting or blocked. A worker that goes quiet without a report gets a reminder.
- **CI, comments and conflicts** go straight back to the worker that owns the PR. After 3 failed attempts the matter goes to the orchestrator.
- **The reviewer** reads the PR without the right to change anything, publishes a review on GitHub and passes its remarks to the worker.
- **Merging** always needs your approval. The worktree is then removed, unless uncommitted or unpushed changes are left in it.
- **The Orchestrator board** in OpenCode Desktop has a kanban, a list of tasks from GitHub and the settings of the steps, in English or Polish, depending on the app's language.

## Installation

Requires OpenCode 2.6.7 or newer, `git`, and for PRs a signed-in `gh`.

1. Copy `package.json`, `README.md`, `src` and `gui` to `~/.config/opencode/plugins/opencode-orchestrator/`. OpenCode loads this folder by itself, without `bun install` or an entry in the configuration. The installation has to be global, as a worktree doesn't see a project's uncommitted configuration.
2. Restart OpenCode if `/orchestrate` doesn't appear. Desktop will ask you to allow the "Orchestrator" plugin.

To change the options, keep the plugin outside `plugins/` and add it in `~/.config/opencode/opencode.json`:

```json
{
  "plugins": [
    { "package": "/full/path/to/opencode-orchestrator", "options": { "maxRunning": 3 } }
  ]
}
```

## Usage

- `/orchestrate <goal>` hands a goal to the orchestrator. You can also pick the **Orchestrator** agent and write normally.
- `/fleet` prints the state of the workers in the chat, also in the terminal.
- In Desktop, click **Orchestrator** in the sidebar, below Automations. The board takes the place of the chat and the menu stays visible, as in Automations. Going to a session or another view closes it.
- **Orchestrator: Toggle board** in the palette (`⌘⇧P`) shows it beside the open session, or in a dialog when there is none.

## The board

**Board** has the same columns as agent-orchestrator:

| Column | What is in it |
|---|---|
| Building | The worker does the task, there is no PR yet |
| Validating | A draft, CI running, fixes after CI, conflicts or a review, or an agent's review in progress |
| In review | The PR waits for a person |
| Ready | Nothing blocks the merge, or the final check is running |
| Done | Merged, closed and stopped (the last 10) |

A yellow frame means the worker has stopped and waits for you.

**Tasks** are the issues of the project's GitHub repository. **Start** creates a worker for an issue and links the two through its PR (`Fixes #number`). The worker reports to the orchestrator of the open session or, if there is none, to the last one used or a new one.

**Steps** set the agent and the model for each step, separately in every project:

| Step | When it works | Without a setting |
|---|---|---|
| Building | A new task and every later instruction | Built-in worker, the orchestrator's model |
| Validating | Fixes after CI, conflicts and a review | As in Building |
| Review | The review of a PR | Built-in reviewer, the orchestrator's model |
| Ready | The last look at a PR, only with **Final check** turned on | As in Building |

You can pick any primary OpenCode agent, also your own. It keeps its instructions, while the limits come from the step: a reviewer changes nothing, and a worker merges nothing. A model given when a worker is created takes precedence over the steps.

## Options

| Option | Default | Meaning |
|---|---|---|
| `publish` | `"pr"` | `"pr"`, `"draft"` or `"branch"` (a local branch only, without GitHub) |
| `maxRunning` | `5` | How many workers and reviewers run at once in a project |
| `maxFixAttempts` | `3` | How many times a worker fixes the same kind of problem; also the limit of automatic reviews of one PR |
| `stages` | `{}` | The agent and model of the steps, e.g. `{"review": {"agent": "build", "model": "provider/model#variant"}}`. Steps: `building`, `validating`, `review`, `ready` |
| `autoReview` | `false` | Review every PR without asking |
| `finalCheck` | `false` | A final check before a PR counts as ready |
| `orchestratorModel` | the session's model | `provider/model` or `provider/model#variant` |
| `mergeMethod` | `"squash"` | `"squash"`, `"merge"` or `"rebase"` |
| `cleanup` | `true` | Remove the worktree after a merge |
| `trustedBots` | `[]` | Logins of bots whose comments should reach the workers |
| `pollSeconds` | `30` | How often to check PRs, in seconds |
| `branchPrefix` | `"fleet/"` | The beginning of branch names |
| `gh` | `"gh"` | The path to GitHub CLI |

`stages`, `autoReview` and `finalCheck` are starting values. After the first change on the **Steps** tab, what you set there applies.

## Security

- Workers get comments only from people with access to the repository and from the bots in `trustedBots`. A stranger's comment on a public PR doesn't steer an agent.
- Workers can't merge PRs or use `git push --force`. Otherwise they have the permissions from your OpenCode configuration, and their requests for approval show on the board as **Needs approval**.
- Anyone can write a GitHub issue. The worker gets its text as a description, not as orders, and the board warns you before starting a task from someone without write access.

## Limitations

- Only GitHub and only OpenCode sessions. It doesn't run Claude Code, Codex or other agents.
- Local branches stay after a merge.
- The API for Desktop panels (contract 1.22) is experimental and may change with a new version of the app.

## Development

```sh
bun install
bun run typecheck
bun test
```

`test/e2e.test.ts` starts a real OpenCode server in a separate home folder, with a scripted model and a stand-in for `gh`. Set `OPENCODE_BIN` to test another version of OpenCode.
