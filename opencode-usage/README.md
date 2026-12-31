# opencode-usage

Shows in OpenCode Desktop how much of a subscription's limit is used: for the model picked in the chat and for every configured provider.

## Usage

- **The ring** beside the model's name shows the limit this model will reach first. It is yellow from 75% and red from 90%.
- **Clicking it** opens the details: all limits of this provider and when they reset.
- **Usage of all providers** at the bottom of the popup opens the **Usage** tab in the side panel. A new, still empty chat has no panel, so the view opens in a dialog.
- **Usage: All providers** in the palette (`⌘⇧P`) does the same.

The data refreshes after every answer of the model, after a change of provider, and every 3 minutes while the window is visible. The interface is in English or Polish.

## Where the data comes from

| Provider | Source |
|---|---|
| Claude Agent | Claude Code (`claude`) on the server, without sending a prompt |
| Anthropic (OAuth sign-in) | `api.anthropic.com/api/oauth/usage` |
| OpenAI, "Sign in with ChatGPT" | Codex CLI (`codex app-server`), signed in to the same account |
| OpenAI (older OAuth sign-in) | `chatgpt.com/backend-api/wham/usage` |
| GitHub Copilot | `api.github.com/copilot_internal/user` |
| LLM Gateway | `api.llmgateway.io/v1/key` |
| LiteLLM | `/key/info` of your proxy |
| OpenCode Console and Go | the OpenCode server |

Other providers are listed with a note that they don't report limits. OpenAI and Anthropic API keys have no subscription limits.

The Anthropic, ChatGPT and Copilot addresses and the query to Claude Code are not officially documented, so they may change.

## Installation

Requires OpenCode 2.6.7 or newer. Copy `package.json`, `README.md`, `src` and `gui` to `~/.config/opencode/plugins/opencode-usage/`. Desktop will ask you to allow the "Subscription usage" plugin.

If `claude` or `codex` is in an unusual place, keep the plugin outside `plugins/` and give the paths in `opencode.json`:

```json
{ "plugins": [{ "package": "/full/path/to/opencode-usage", "options": { "claude": "/path/to/claude", "codex": "/path/to/codex" } }] }
```

## Security

A key or token goes only to the provider it belongs to, and never to the interface or to disk. The plugin doesn't read the sign-ins of Claude Code and Codex: it asks the programs themselves. It queries a provider at most once every 10 seconds and waits 5 minutes when the provider asks it to slow down.

## Development

```sh
bun install
bun run typecheck
bun test
```
