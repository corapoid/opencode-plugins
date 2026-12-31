# opencode-github-account

Shows the avatar of the active GitHub account in OpenCode Desktop and switches between the accounts signed in to GitHub CLI (`gh`).

## Usage

- The avatar and login are at the bottom of the sidebar. When the sidebar isn't visible (tabs at the top, or the menu collapsed), the avatar is in the top right corner.
- Click it and pick an account. **GitHub: Switch account** in the palette (`⌘⇧P`) does the same.
- Other plugins can have icons in the same row, such as `opencode-agent-updates` and `opencode-aws`.
- A change made in the terminal (`gh auth switch`) appears in the app after about 2 seconds.
- Add a new account in the terminal with `gh auth login`.

The interface is in English or Polish, depending on the app's language.

## What switching changes

Switching is `gh auth switch`, so it applies to **the whole computer**, also to the terminal and to agents already at work.

| | Does it change? |
|---|---|
| `gh` commands: PRs, issues, reviews | Yes |
| `git push` and `git pull` over HTTPS | Yes, if git signs in through `gh` (`gh auth setup-git`) |
| `git push` and `git pull` over SSH | No, the SSH key decides |
| The author of commits (`user.name`, `user.email`) | No, that is a git setting |

## Installation

Requires OpenCode 2.6.7 or newer and a `gh` that supports `gh auth status --json`.

Copy `package.json`, `README.md`, `src` and `gui` to `~/.config/opencode/plugins/opencode-github-account/`. Desktop will ask you to allow the "GitHub account" plugin.

If `gh` isn't on the server's PATH, keep the plugin outside `plugins/` and give the path in `opencode.json`:

```json
{ "plugins": [{ "package": "/full/path/to/opencode-github-account", "options": { "gh": "/opt/homebrew/bin/gh" } }] }
```

## Security

The plugin doesn't ask `gh` for tokens and stores none. It switches only to accounts `gh` already knows. The app loads the avatars from the address GitHub gives.

## Limitations

- When the server has `GH_TOKEN` or a similar variable set, the account follows from it and can't be switched.
- Avatars from GitHub Enterprise Server may need a login. You then see the first letter of the account's login.

## Development

```sh
bun install
bun run typecheck
bun test
```
