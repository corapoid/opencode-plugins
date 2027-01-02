# Changelog

Each plugin has its own version, the one in its `package.json`. The newest is first. This repository starts with the versions of 2026-12-31. Earlier ones are listed for the history, but were not published.

## opencode-software-factory

### 0.5.0 - 2027-01-02

- Grouped skills into searchable, collapsible categories with responsive tiles. Select the file to edit when a skill exists in multiple locations.

### 0.4.0 - 2027-01-02

- Added project settings for Autopilot, PR paths, extra label, file limit and Copilot review mode. Pilot checks each new commit before review and merge.

### 0.3.0 - 2027-01-02

- Added opt-in Pilot: GitHub monitoring, sub-issues, dependency scheduling, recovery, review and documentation merge gates, CI acceptance, retrospectives and a headless runner.

### 0.2.0 - 2027-01-02

- Redesigned the panel with one runtime selector, role icons, compact lists and collapsible file details and issue creation.

### 0.1.0 - 2027-01-02

- Added the Software Factory panel, project agent and skill editors, OpenCode sessions, GitHub board and optional Orchestrator integration.

## opencode-projects

### 0.6.4 - 2026-12-31

- Fixed: the terminal slides in and out again. Since 0.6.2 it appeared and went away at once.
- Fixed: since 0.6.3 the list of projects ended too high, and what is at the foot of the sidebar moved a little as the terminal opened or closed.

### 0.6.3 - 2026-12-31

- **Terminal** is now the last item of the menu, below those of the other plugins. **Automations** takes the covered place of **Home**.
- Fixed: a folder that OpenCode knows under several ids was listed several times, each with the name of its parent folder. It is one project now, with the sessions of all of them.
- The parent folder beside projects of the same name reads `…/folder`, so that it isn't taken for a label.
- Fixed: after the app's language changes, titles and tooltips follow it at once. Some stayed in the previous one.

### 0.6.2 - 2026-12-31

- Fixed: the lower part of the sidebar moved while the terminal opened or closed. It now stays in its place.

### 0.6.1 - 2026-12-31

- Fixed: **Terminal** in the menu stayed bright while the search or another dialog dimmed the window.

### 0.6.0 - 2026-12-31

- The terminal is as wide as the page above it, and the sidebar goes down to the window's end.
- Works with tabs at the top: the list of projects opens from the titlebar in place of **Home**, and the terminal has its icon there.
- **Sessions**, **Session artifacts** and each group of artifacts in the right panel collapse, and stay so.
- Only one entry of the menu is marked as open. An open terminal and a project under a plugin's page no longer look like the current page.

### 0.5.0 - 2026-12-31

- One terminal for the whole window, the same in every project and on every screen. Its shell keeps running when the panel is hidden, the project changes or the app restarts.
- Shortcut ⇧⌘J for the terminal, several terminals at once, and a height you can drag.
- The right panel stays closed once you close it, also after a restart.

### 0.4.0 - 2026-12-31

- **Terminal** in the menu in place of **Home**, and a terminal button in the session's header.

### 0.3.0 - 2026-12-31

- **New session** at the top of the menu always starts without a project and without the right panel. Such chats are listed under **No project**.
- New look of the list: icons with colors, collapsing sections, pinned projects on top, and a menu for each project.
- Project settings with pages: General, Repositories and Advanced.
- Projects with the same name also show their parent folder.

### 0.2.0 - 2026-12-31

- A project can have several repositories, added in its settings or by the agent from the chat.
- Instructions for agents, which every session of the project gets.

### 0.1.1 - 2026-12-31

- Fixed: the plugin didn't start when installed, as it used a service only built-in plugins may use.
- Fixed: the list could cover the GitHub account's row when the app showed its update button.

### 0.1.0 - 2026-12-31

- First version: a list of projects in the sidebar, and a panel with the project's sessions and the session's artifacts.

## opencode-orchestrator

### 0.3.0 - 2027-01-02

- Wait for Copilot on the latest commit, request another review when necessary and discard outdated verdicts.

### 0.2.9 - 2027-01-02

- Added Factory model selection, interrupted worker retry and reviewed-commit checks for Pilot.

### 0.2.8 - 2026-12-31

- The page opens and closes at once, without fading.
- While it loads, it says so only after a moment, so that nothing flashes as it opens.

### 0.2.7 - 2026-12-31

- Fixed: after the app's language changes, titles and tooltips follow it at once. Some stayed in the previous one.
- Clearer wording of some messages in English and Polish.

### 0.2.6 - 2026-12-31

- Works with tabs at the top, where the board opens from the titlebar.
- Fixed: **Automations** stayed marked in the menu when the board was opened from it.

### 0.2.5 - 2026-12-31

- Marked as experimental.

### 0.2.4 - 2026-12-31

- The board leaves room for the window's terminal.

### 0.2.3 - 2026-12-31

- Opening the board closes other plugins' pages, such as Plugins.

### 0.2.2 - 2026-12-31

- The menu item leaves room for the project list of `opencode-projects`.

### 0.2.1 - 2026-12-31

- The board opens beside the sidebar, like Automations, instead of over the whole window.

### 0.2.0 - 2026-12-31

- A kanban board with the columns Building, Validating, In review, Ready and Done.
- A list of tasks from the project's GitHub issues.
- An agent and a model for each step, set separately in every project.
- English and Polish.

### 0.1.1 - 2026-12-31

- **Orchestrator** in the sidebar, below Automations. The panel used to be called Fleet.

### 0.1.0 - 2026-12-30

- First version: an orchestrator, workers in git worktrees, a reviewer, and PRs followed through CI and review to the merge.

## opencode-plugins

### 0.2.2 - 2026-12-31

- The page opens and closes at once, without fading.
- While it loads, it says so only after a moment, so that nothing flashes as it opens.

### 0.2.1 - 2026-12-31

- Fixed: after the app's language changes, titles and tooltips follow it at once. Some stayed in the previous one.
- Clearer wording of some messages in English and Polish.

### 0.2.0 - 2026-12-31

- Finds new versions of plugins added from a folder of a repository, proposes the update in a notice and shows the number of updates in the menu. Also covers plugins copied by hand whose `package.json` names their repository.
- **Update all**.
- Works with tabs at the top, where the page opens from the titlebar.
- Fixed: **Automations** stayed marked in the menu when the page was opened from it.

### 0.1.2 - 2026-12-31

- Fixed: a plugin listed outside the main configuration file, for example in `~/.opencode/opencode.json`, couldn't be turned off. It is now turned off and removed in the file that lists it.
- Plugins from a project's configuration can be turned off and removed. The page asks before it switches one.
- No switch for plugins that are in no file.

### 0.1.1 - 2026-12-31

- The page leaves room for the window's terminal.

### 0.1.0 - 2026-12-31

- First version: a page with plugins, connectors and skills, with search, switches, removal and adding from a link, npm, an archive or a folder.

## opencode-aws

### 0.1.5 - 2026-12-31

- Fixed: after the app's language changes, titles and tooltips follow it at once. Some stayed in the previous one.
- Clearer wording of some messages in English.

### 0.1.4 - 2026-12-31

- Fixed: the line at the foot of the sidebar moved while the terminal opened or closed.

### 0.1.3 - 2026-12-31

- Stays at the bottom of the sidebar beside the terminal of opencode-projects.

### 0.1.2 - 2026-12-31

- The icon is the plugin's own and no longer needs `opencode-github-account` for its place at the bottom of the sidebar. A click opens the list of accounts there in every case.

### 0.1.1 - 2026-12-31

- The official AWS mark in place of a thin drawing, larger in the sidebar.

### 0.1.0 - 2026-12-31

- First version: AWS accounts with the state of their sessions and the time left, and login through SSO, saml2aws and aws-azure-login.

## opencode-github-account

### 0.1.10 - 2026-12-31

- Fixed: after the app's language changes, titles and tooltips follow it at once. Some stayed in the previous one.

### 0.1.9 - 2026-12-31

- Fixed: the line at the foot of the sidebar moved while the terminal opened or closed.

### 0.1.8 - 2026-12-31

- Stays at the bottom of the sidebar beside the terminal of opencode-projects.

### 0.1.7 - 2026-12-31

- Shows only the GitHub account. The icons of `opencode-aws` and `opencode-agent-updates` are now drawn by those plugins, so update all three together.

### 0.1.6 - 2026-12-31

- Buttons of other plugins can set the size of their icon.

### 0.1.5 - 2026-12-31

- Several plugins can have a button in the account's row, with a color of its own.

### 0.1.4 - 2026-12-31

- A name, description and icon for the Plugins page.

### 0.1.3 - 2026-12-31

- Fixed: clicking the agent updates icon did nothing.

### 0.1.2 - 2026-12-31

- Room in the account's row for the icon of `opencode-agent-updates`.

### 0.1.1 - 2026-12-31

- The message about a switched account goes away after 3 seconds.

### 0.1.0 - 2026-12-31

- First version: the active account with its avatar, and switching between the accounts of GitHub CLI.

## opencode-agent-updates

### 0.1.8 - 2026-12-31

- Fixed: after the app's language changes, titles and tooltips follow it at once. Some stayed in the previous one.

### 0.1.7 - 2026-12-31

- Fixed: the line at the foot of the sidebar moved while the terminal opened or closed.

### 0.1.6 - 2026-12-31

- Stays at the bottom of the sidebar beside the terminal of opencode-projects.

### 0.1.5 - 2026-12-31

- The icon is the plugin's own and no longer needs `opencode-github-account` for its place at the bottom of the sidebar.

### 0.1.4 - 2026-12-31

- A name, description and icon for the Plugins page.

### 0.1.3 - 2026-12-31

- Fixed: after an update of the plugin, a running server kept the results of the old version.

### 0.1.2 - 2026-12-31

- Fixed: clicking the icon in the GitHub account's row did nothing.

### 0.1.1 - 2026-12-31

- Logos before the names of the agents.
- The icon is in the GitHub account's row.
- Fixed: Codex had no version when macOS took long to check it on its first run.

### 0.1.0 - 2026-12-31

- First version: installed and newest versions of ten agents, and updates after you confirm the commands.

## opencode-usage

### 0.1.4 - 2026-12-31

- Fixed: after the app's language changes, titles and tooltips follow it at once. Some stayed in the previous one.

### 0.1.3 - 2026-12-31

- `package.json` names the repository, so that opencode-plugins finds new versions.

### 0.1.2 - 2026-12-31

- A name, description and icon for the Plugins page.

### 0.1.1 - 2026-12-31

- Fixed: with a newer Codex the plugin said that Codex wasn't signed in.

### 0.1.0 - 2026-12-31

- First version: a ring with the limit of the chat's model, its details, and a tab with all providers.
