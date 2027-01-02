# Software Factory

Experimental native panel for OpenCode Desktop 2.7.0+. Uses the current session's directory. No separate dashboard server.

## Install

In **Plugins → Add** paste `https://github.com/corapoid/opencode-plugins/tree/main/opencode-software-factory`. Alternatively, from this folder:

```sh
mkdir -p ~/.config/opencode/plugins/opencode-software-factory
cp -R package.json README.md src gui ~/.config/opencode/plugins/opencode-software-factory/
```

Open a session at the repository root. Choose **Software Factory** in the sidebar or command palette. In the terminal, `/factory` lists the roles and local skills.

## Use

Choose OpenCode or Claude above the list, then select an agent. **Details** shows the file path and YAML. Use **+ New issue** on Board to expand the issue form.

- **Flow:** Griller → Spec writer → Ticket cutter → Planner → Builder → Reviewer → Merger → Retro. Choose OpenCode or Claude on a row. Review the system prompt and model before saving. New OpenCode agents default to `opencode/muse-ember-1.1-free`, subject to provider availability and quotas. Blank model or step limit inherits defaults. Each runtime has a separate file. Saving creates or updates `.opencode/agents/<role>.md` or `.claude/agents/<role>.md`.
- **Start session:** save the OpenCode role, enter a task and confirm. This creates a regular session in your current directory with project permissions. It can modify files. Use a separate worktree for concurrent edits. The flow is a guide; each session starts independently. Claude files are editable but the panel does not launch Claude Code.
- **Skills:** filter and edit the Markdown body of project skills under `.agents/skills`, `.opencode/skills` and `.claude/skills`. The editor preserves YAML. It skips symbolic links, excludes global skills and rejects stale versions or files over 512,000 bytes. Save before switching projects. Changes stay on disk; review them in Git.
- **Board:** install and authenticate GitHub CLI (`gh auth status`). View up to 50 open issues and five recent Actions runs. New issues start without a ready label. Review ticket content and apply `ready-for-agent` in GitHub to enable Start.
- **Runs:** install [Orchestrator](../opencode-orchestrator) for worktree execution, progress events, session links, review, stop and merge. Its own agent, model, concurrency and merge settings apply. Only start trusted issues. Worktrees share machine access. Cookout and Sandcastle are separate tools and are not required or launched by this plugin.

If a new agent is missing, use `/reload` and check its YAML and mode. For an unavailable RPC, verify that both the server and Desktop loaded the plugin for this project.

## Pilot · opt-in automation

1. Use a trusted GitHub project with a default branch, GitHub CLI write access and [Orchestrator 0.2.9](../opencode-orchestrator) in PR publishing mode. Use one OpenCode service and one checkout per repository. Worktrees share machine permissions. Model calls and CI can incur costs.
2. In **Pilot**, choose **Supervised** (human merges) or **Auto** (limited documentation merges). Confirming creates missing labels and starts watching. The default **Off** leaves manual tools available. No automation starts on installation.
3. Add `factory:autopilot` to an open issue authored by your authenticated GitHub account. Keep `ready-for-agent` off the parent. The oldest eligible issue among the last 100 is picked up on the next cycle, normally within 40 seconds. Removing the label pauses dispatch on the next cycle.
4. The planner uses the issue description to generate 2–50 vertical tasks with dependencies and anticipated write paths. Factory checks the graph, creates GitHub sub-issues in batches, and starts independent workers. Avoid changing ticket scope during execution. Pilot uses `opencode/muse-ember-1.1-free` for planning, workers, review and retrospective; override via the Factory plugin's `options.model` (`provider/model`). Orchestrator has its own coordinator and stage agents.
5. **Pilot** displays progress, activity and worker session links. Use **Runs** for review, merge or intervention. Scheduler capacity adapts to CPU load and free memory up to four builders and respects Orchestrator's own limits. Declared path overlap postpones work; it cannot detect every possible conflict. Failed workers get up to three retries. Pilot requests one review on green CI. Review changes return to the worker; a changed commit needs human review.
6. **Auto** considers one PR per cycle. It requires `easy-to-undo`, no `hard-to-undo`, a clean PR to the default branch, a reviewer approval for the current SHA, passing checks, and 1–20 added or modified Markdown files under `docs/` or `README.md`. All application code needs human merge. Protect the default branch and require your own reviews and CI in GitHub.
7. After delivery, Factory checks GitHub check runs on the default branch. Configure CI on PRs **and pushes** with job names containing `typecheck`, `unit`, `integration` and `e2e` (or `playwright`). All reported checks must succeed. Factory monitors those tests; the repository supplies the test commands, coverage limits and browser environment. It posts a retrospective on the parent and leaves it open for final acceptance.

**Pause** and **Off** stop new dispatch; already running work continues. **Resume** uses persisted state for this directory. Three consecutive non-quota cycle errors or a 12-hour run pause scheduling. **Stop run** interrupts assigned workers and retires the parent locally; it does not delete worktrees, issues or PRs. Check active reviews in Orchestrator. Use a new parent to restart a retired run.

The timer runs in the OpenCode service while the project plugin is loaded. To keep it loaded without Desktop, use `npm ci` in this plugin's source folder and run `npm run runner -- /absolute/project/path` under a process supervisor. The helper connects to the shared OpenCode service and never enables automation. No OS daemon is installed.

## Development

Use Node 24, npm and OpenCode 2.7.0. From this checkout run `npm ci`, `npm run typecheck`, `npm test`, `npm run smoke` and `npx bun test/pipeline.mjs`. The integration tests use both plugin folders, temporary repositories, a disposable OpenCode service, a fake GitHub CLI and a scripted model.
