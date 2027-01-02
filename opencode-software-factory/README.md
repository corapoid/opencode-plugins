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

## Development

Use Node 24, npm and OpenCode 2.7.0. Run `npm ci`, `npm run typecheck`, `npm test` and `node test/smoke.mjs`. The smoke test uses a disposable home and OpenCode service to exercise real RPC reads and writes without a model request.
