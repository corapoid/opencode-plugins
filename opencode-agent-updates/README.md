# opencode-agent-updates

Shows the versions of the coding agents installed on the computer in OpenCode Desktop and updates them.

## Usage

- **Settings › Agent versions** (or **Agent versions** in the palette, `⌘⇧P`): the agents, their versions and the newest available ones.
- **Update** beside an agent, or **Update all**. You see the exact commands and confirm them before they run.
- When there are updates, an icon with their number appears and opens this page. With the `opencode-github-account` plugin it is in the GitHub account's row, otherwise at the bottom of the sidebar.

Versions are checked after the start and every 6 hours. **Check now** does it at once. After a failed check the plugin tries again sooner.

If an agent doesn't tell its version in time, the plugin takes it from the name of the folder it is installed in. macOS can take over 20 seconds to check a large program when it first runs.

## Agents

Claude Code, Codex, OpenCode CLI, GitHub Copilot CLI, Gemini CLI, Goose, Cursor Agent, Amp, Qwen Code and Crush. Only installed ones are listed. Goose, Amp, Qwen Code and Crush have the first letter of their name instead of a logo.

| Installed with | Newest version from | Update |
|---|---|---|
| Homebrew | `brew info` | `brew upgrade` |
| npm, Bun, pnpm | the npm registry | installs `@latest` with the same program |
| its own installer | the npm registry or GitHub | the agent's updater, e.g. `claude update` |

Cursor Agent doesn't publish the number of its newest version, so it has **Look for an update** instead.

OpenCode CLI is the separate terminal program. Desktop has its own copy and updates it by itself.

## Installation

Requires OpenCode 2.6.7 or newer. Copy `package.json`, `README.md`, `src` and `gui` to `~/.config/opencode/plugins/opencode-agent-updates/`. Desktop will ask you to allow the "Agent updates" plugin.

## Security

The interface sends only the agent's name to the server. The commands are written in the plugin and run without a shell, one after another, for at most 15 minutes each. Checking alone installs nothing, though Homebrew may refresh its lists.

## Development

```sh
bun install
bun run typecheck
bun test
```
