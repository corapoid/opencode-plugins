# opencode-plugins

Eight plugins for daily work in [OpenCode](https://github.com/anomalyco/opencode) Desktop. They add projects of several repositories, one terminal for the whole window, a page to manage plugins, an orchestrator of agents, and your accounts, agent versions and limits at a glance.

![The Plugins page in OpenCode Desktop](docs/plugins.png)

## Plugins

| Folder | What it does |
|---|---|
| [opencode-software-factory](opencode-software-factory) | **Experimental · 2.7.0+.** Edit project agents and skills, start sessions, track GitHub tickets and CI, and optionally run tickets with Orchestrator. |
| [opencode-projects](opencode-projects) | A list of projects in the sidebar. A project opens as its chat beside its sessions and what they made, and can have several repositories and its own instructions. Also adds one terminal for the whole window. |
| [opencode-orchestrator](opencode-orchestrator) | **Experimental.** Splits a goal into tasks, runs agents in separate git worktrees and follows their PRs until they are merged. |
| [opencode-plugins](opencode-plugins) | A page with all plugins, connectors and skills. Adds new ones from a link, npm, an archive or a folder, and finds new versions of those from a repository. |
| [opencode-aws](opencode-aws) | Shows which AWS accounts have an active session and for how long, and logs in to them. |
| [opencode-github-account](opencode-github-account) | Shows the active GitHub account and switches between the accounts of GitHub CLI. |
| [opencode-agent-updates](opencode-agent-updates) | Shows the versions of the coding agents on the computer and updates them. |
| [opencode-usage](opencode-usage) | Shows how much of a subscription's limit is used. |

Each works on its own. Software Factory also connects to Orchestrator for worktree runs. The details, options and limitations are in the README of each folder, and the history in the [changelog](CHANGELOG.md).

## Installation

Requires OpenCode 2.6.7 or newer. The plugins were made and tested on macOS. They work with the tabs in the sidebar and at the top, in English and Polish.

Start with the Plugins page:

```bash
git clone https://github.com/corapoid/opencode-plugins.git
mkdir -p ~/.config/opencode/plugins/opencode-plugins
cd opencode-plugins/opencode-plugins && cp -R package.json README.md src gui ~/.config/opencode/plugins/opencode-plugins/
```

Then add the others in OpenCode, with **Plugins → Add** and a link to the folder, for example:

```
https://github.com/corapoid/opencode-plugins/tree/main/opencode-projects
```

You can also copy each by hand, the same way as the first one. A plugin runs code with your permissions, so look through what you install.

## Development

In a plugin's folder:

```bash
bun install
bun run typecheck
bun test
```

The tests start a real `opencode` server in a temporary home folder. They use stand-ins for `gh`, `aws` and the agents.

## License

[MIT](LICENSE). The code and icons of other authors are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
