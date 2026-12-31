# opencode-projects

Brings order to the projects in the sidebar of OpenCode Desktop. Clicking a project opens its chat, and beside it the project's sessions and everything the open session made. A project can have several repositories and its own instructions for agents.

## Usage

- **New session** at the very top of the menu (also `⌘T`) always starts a chat without a project and without the panel on the right. You can pick a project under the message box.
- **Terminal** is the last item of the menu. It is one terminal for the whole window, below the page and beside the sidebar, the same in every project and on every screen. See below.
- **The right panel** stays the way you leave it. Once you close it, other projects and sessions open without it, also after the app restarts. The button in the top right corner brings it back.
- **Tabs at the top** work too. The folder icon in the titlebar, in place of **Home**, opens the list of projects, and the terminal's icon is at the other end.
- **Home** opens from the palette (`⌘⇧P`). The app doesn't let plugins remove its own items, so its row or icon is covered: in the menu by **Automations**, which moves up.
- **Projects** replace the app's session list. The most recently active ones come first. Section headers collapse.
- **Click a project**: its last session opens on the left, the **Project** panel on the right.
- **Hover over a project**: `+` starts a new session in it, and `⋯` opens a menu: open in an editor, pin, rename, settings, hide.
- **Pinned** projects are listed separately at the top. Change their order from the project's menu.
- **No project** collects the chats without a project. It appears after the first one.
- A spinner beside a project means an agent is working, a yellow dot that it waits for you, and a red one that the session ended with an error.
- Two projects with the same name also show the name of the folder they are in.
- **Sessions**, **Session artifacts** and each group of artifacts in the panel collapse when you click their header. The plugin remembers it, and the other list gets the room.
- **Project: sessions and artifacts** in the palette (`⌘⇧P`) opens the panel too.

The `⋯` beside the **Projects** header brings back the app's session list and shows hidden projects. Hiding deletes nothing.

## Terminal

- **Terminal** in the menu, the same icon in the session's header and ⇧⌘J show and hide it. You can change the shortcut in the app's shortcut settings.
- Hiding it or switching projects interrupts nothing: the shell and its programs keep running.
- `+` opens another terminal in the folder of the project on screen. Those already open stay in their folders.
- `×` or `exit` ends the shell. The panel goes away after the last one.
- Drag the top edge to change the height.
- The right-click menu copies the selected text. ⌘C doesn't, as the app doesn't tell plugins what is selected.
- ⌃\` still opens the session's own terminal, which is built into the app.

## Project settings

Open them from `⋯` beside a project or with the sliders icon in the **Project** panel.

- **General**: name, icon and color, instructions for agents, pinning and hiding. Saved automatically.
- **Repositories**: the project's repositories.
- **Advanced**: the project's folder.

## Repositories and instructions

- **Instructions for agents** work like a master `AGENTS.md`: every session of the project gets them, also in subfolders, worktrees and subagents. They are stored in OpenCode, not in any repository.
- **Repositories**: give a folder or a git address. Each can have a short description, which agents read too.
- **From the chat**: write, for example, "add the repo ~/code/api to the project" or "take api off the project". The list changes for this session and all later ones.

With every request the agent sees the list of repositories with their folders and descriptions. If a repository has an `AGENTS.md` or `CLAUDE.md`, the agent is also told to read it before working there. In the chat, point to a repository with `@name`.

- Sessions start in the main repository. Changes in the others are not in **Show changes**, as the app compares only the main one, but files written with the agent's tools are among the artifacts.
- A folder added by an agent needs your permission, like any folder outside the session, unless your configuration allows everything. OpenCode may also ask when an agent first works in an added repository.
- A git address gives a read-only copy, refreshed once a day. To change a repository, clone it first and add its folder.
- Addresses with a login or a token are refused, as they would reach the model.
- For a project made only of repositories, open an ordinary folder as a project and add the repositories to it.

## Artifacts

| Group | What is in it | On click |
|---|---|---|
| Published | artifacts the session published, if the app has them turned on | the page |
| Documents and images | Markdown, HTML, PDF, images, office files, CSV and similar | Markdown opens ready to read, the rest in a file tab |
| Files | other files created or changed, with the number of lines added and removed | a file tab |
| Links | PRs and issues the agent created or gave in its answer | the page |

**Show changes** opens the comparison in the app.

## Limitations

- HTML opens as code, as the app doesn't let plugins open the page preview. The eye icon in the file tab turns the preview on.
- Files created only by a terminal command are listed in projects with git. In a plain folder you see those the agent wrote with its own tools.
- Projects without a single session are listed only if they have git.
- The app doesn't tell plugins whether the sidebar is hidden. The plugin follows its button and shortcut. If you hide it with a command from the palette, an open terminal keeps its old width until you use the button.

## Installation

Requires OpenCode 2.6.7 or newer. Copy `package.json`, `README.md`, `src` and `gui` to `~/.config/opencode/plugins/opencode-projects/`.

The plugin stores the instructions, the list of repositories, the project's name and its look in OpenCode. It doesn't change the project's files. Sessions without a project get empty folders of their own in `~/.local/share/opencode/scratch/`. Instructions, names, descriptions and repository paths go to the model along with the chat.

The window's terminal runs in the plugin's own program, `src/shell.ts`, which passes keys to your shell. Its sockets are in `~/.local/state/opencode-projects/` and only your user account can reach them. What you type doesn't go to the model.

## Icons

The project icons come from [Tabler Icons](https://tabler.io/icons) (MIT).

## Development

```sh
bun install
bun run typecheck
bun test
```
