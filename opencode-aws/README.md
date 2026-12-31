# opencode-aws

Shows the AWS accounts configured on this computer in OpenCode Desktop: which have an active session and for how long. Logs in to them with one click.

## Usage

- **The AWS icon** at the bottom of the sidebar, beside the GitHub account, shows the number of active sessions. It turns yellow when one of them ends within 15 minutes.
- **Click the icon** to see the accounts with the time left and a **Log in** button.
- **The arrows beside an active session** log in again before it ends.
- **Check in AWS** asks AWS whether the sessions really work. Otherwise the plugin only reads files on disk.
- The same list is in **Settings → AWS accounts**, and the palette (`⌘⇧P`) has **Log in to an AWS account**.

## Where the accounts come from

The plugin keeps no list of its own. It reads `~/.aws/config`, `~/.aws/credentials`, `~/.aws/sso/cache` and `~/.saml2aws`.

| Profile | How it logs in |
| --- | --- |
| SSO | `aws sso login`, in the browser. If an expired session can still be renewed, no browser is needed |
| saml2aws | `saml2aws login`, with the password saved by saml2aws. The number for Authenticator appears on the list |
| Azure AD without an account in saml2aws | `aws-azure-login`, if it is installed |
| A role through another profile | the same way as that profile |

When a profile has both SSO and saml2aws, the plugin picks SSO, as AWS CLI does.

If a password or a code has to be typed, **Log in in the terminal** appears. It opens the same command in the session's terminal or, outside a session, copies it to the clipboard.

## The time left

- **Renews itself** means an SSO session that AWS CLI extends as long as it is used. The time beside it is that of the current token. AWS doesn't tell when the renewing ends.
- If `~/.aws/credentials` has a copy of an SSO session's keys, logging in refreshes it. The plugin doesn't add new profiles there.
- **Unknown** means keys without a saved expiry. **Check in AWS** checks them.

## Security

- Keys and tokens never reach the app's window or the model. The window gets names, account numbers, roles and times.
- The plugin doesn't ask for passwords and doesn't see them.
- Programs run without a shell and without `AWS_PROFILE` or keys from environment variables.

## Installation

Requires OpenCode 2.6.7 or newer. Copy `package.json`, `README.md`, `src` and `gui` to `~/.config/opencode/plugins/opencode-aws/`. Desktop will ask you to allow the "AWS accounts" plugin.

## Options

`folders` (a list) replaces the folders where `aws`, `saml2aws` and `aws-azure-login` are looked for.

## Development

```sh
bun install
bun run typecheck
bun test
```

The tests use stand-ins for `aws` and `saml2aws` in a temporary home folder.

The AWS mark comes from [AWS Toolkit](https://github.com/aws/aws-toolkit-vscode) (Apache 2.0) and is a trademark of Amazon.
