# opencode-plugins

A **Plugins** page in the sidebar of OpenCode Desktop: all plugins, connectors (MCP) and skills in one place, with search, switches and a way to add new ones.

## Usage

- **The switch** turns an item on or off at once.
- **Click a row** to see the details: version, source, identifier and the text of an error.
- **`⋯` in a row**: update, show in Finder, open the plugin's page, remove.
- **Update** and **Update all** appear when there are new versions, as in "0.1.2 → 0.2.0".
- **`⋯` at the top**: check for updates, the plugins folder and the configuration file.

With tabs at the top the page opens from the puzzle icon in the titlebar.

## Updates

The plugin looks for new versions after the app starts and then every 6 hours. When it finds one, a notice proposes the update, and the number of updates stands beside **Plugins** in the menu. Nothing is updated without your click.

- **Whole repositories and npm packages** are checked and updated by OpenCode.
- **Plugins from a folder of a repository** are checked here: the plugin asks the repository for its last commit, and if it is new, reads the version in `package.json`. The update replaces the plugin's folder and keeps the old one aside. If you changed files in that folder, your changes stay only in the old one.
- **Plugins copied by hand** are checked too if their `package.json` has `repository` with an address and, for a plugin in a folder, a `directory`.
- A folder with its own `.git`, a symbolic link, an archive and a folder without `repository` are left alone.

A new version has to have a higher number in `package.json`. For plugins without versions, any new commit counts.

## Adding

**Add** accepts:

| Source | Example |
|---|---|
| a repository | `https://github.com/name/repo`, `name/repo`, `git@server:team/repo.git` |
| a folder in a repository | `https://github.com/name/repo/tree/main/packages/plugin` |
| an npm package | `@name/plugin` |
| an archive | a `zip`, `tgz` or `tar` file, also from a link |
| a folder | any folder on this computer |

First you see what is inside: the name, version, author, what the plugin does and which packages it installs. Until then nothing runs and nothing is installed.

- **A plugin from a repository or npm** goes into the configuration, and OpenCode installs it and tells you about new versions.
- **A plugin from an archive, a folder or a subfolder of a repository** is copied to `~/.config/opencode/plugins/`. Those from a repository are checked for new versions. For the rest, add a newer version again, and it replaces the old one.
- **Skills** (folders with a `SKILL.md`, also from Claude Code plugins) are copied to `~/.config/opencode/skills/`. You choose which. OpenCode doesn't use the commands, agents and hooks of Claude Code plugins.

A plugin runs code with your permissions, so add only those you trust.

## Removing

Removed and replaced files go to `~/.local/share/opencode/plugins-removed/`, from where you can bring them back. A plugin from a repository or npm leaves the configuration.

## Limitations

- Links with a password or a token are refused. Private repositories work if git on this computer has access to them.
- A repository with only the sources, without built code, can't be added from a link. Its npm package usually works.
- The packages a plugin needs are installed without running their scripts. A few may not work because of that.
- Plugins added by a program that starts OpenCode are listed without a switch, as they are in no file.
- The **Extensions** page in OpenCode's settings stays, as a plugin can't replace it.

## What it changes on disk

The file `~/.config/opencode/opencode.json` (or `.jsonc`): the `plugins` list, whether connectors in `mcp` are on, and the rules for skills in `permissions`. A plugin listed in another file, such as `~/.opencode/opencode.json` or a project's configuration, is turned off and removed in that file, as it has no effect elsewhere. Before a project's plugin is switched, the page asks you. The rest of the file and its comments stay as they were. If the file can't be read, nothing changes.

## Your own plugin on the list

The page takes the name, description and icon from `package.json`:

```json
{
  "displayName": "Notes",
  "description": "Keeps notes of your sessions.",
  "opencode": {
    "icon": "./icon.svg",
    "locales": { "pl": { "title": "Notatki", "description": "Zapisuje notatki z sesji." } }
  }
}
```

## Installation

Requires OpenCode 2.6.7 or newer. Copy `package.json`, `README.md`, `src` and `gui` to `~/.config/opencode/plugins/opencode-plugins/`.

The icons come from [Tabler Icons](https://tabler.io/icons) (MIT), and the configuration editor from [jsonc-parser](https://github.com/microsoft/node-jsonc-parser) (MIT).

## Development

```sh
bun install
bun run typecheck
bun test
```
