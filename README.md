# opencode-plugins

Seven plugins for [OpenCode](https://github.com/anomalyco/opencode) Desktop: projects, an agent orchestrator, a plugins page, AWS and GitHub accounts, agent updates and subscription usage. The interface is in English and Polish, the documentation in Polish.

![Projekt z czatem, sesjami i artefaktami](docs/projekty.png)

## Wtyczki

| Folder | Co robi |
|---|---|
| [opencode-projects](opencode-projects) | Lista projektów w menu bocznym. Projekt otwiera się jako czat obok listy sesji i ich artefaktów, może mieć kilka repozytoriów i własne instrukcje. Dodaje też wspólny terminal okna. |
| [opencode-orchestrator](opencode-orchestrator) | Dzieli cel na zadania, uruchamia agentów w osobnych git worktree i pilnuje ich PR-ów aż do scalenia. |
| [opencode-plugins](opencode-plugins) | Strona ze wszystkimi wtyczkami, konektorami i umiejętnościami. Dodaje nowe z linku, npm, paczki lub folderu. |
| [opencode-aws](opencode-aws) | Pokazuje, na których kontach AWS masz aktywną sesję i na jak długo, oraz do nich loguje. |
| [opencode-github-account](opencode-github-account) | Pokazuje aktywne konto GitHub i przełącza między kontami z GitHub CLI. |
| [opencode-agent-updates](opencode-agent-updates) | Pokazuje wersje agentów na komputerze i je aktualizuje. |
| [opencode-usage](opencode-usage) | Pokazuje, ile z limitu subskrypcji już zużyto. |

Każda działa osobno. Szczegóły, opcje i ograniczenia są w README w jej folderze.

## Instalacja

Potrzebny jest OpenCode 2.6.7 lub nowszy. Wtyczki powstały i były sprawdzane na macOS.

Zacznij od strony Wtyczki:

```bash
git clone https://github.com/corapoid/opencode-plugins.git
mkdir -p ~/.config/opencode/plugins/opencode-plugins
cd opencode-plugins/opencode-plugins && cp -R package.json README.md src gui ~/.config/opencode/plugins/opencode-plugins/
```

Pozostałe dodasz już w OpenCode: **Wtyczki → Dodaj** i link do folderu, np.

```
https://github.com/corapoid/opencode-plugins/tree/main/opencode-projects
```

Możesz też skopiować każdą ręcznie, tak samo jak pierwszą. Wtyczka uruchamia kod z Twoimi uprawnieniami, więc najpierw przejrzyj, co instalujesz.

![Strona Wtyczki](docs/wtyczki.png)

## Rozwój

W folderze wtyczki:

```bash
bun install
bun run typecheck
bun test
```

Testy uruchamiają prawdziwy serwer `opencode` w tymczasowym folderze domowym. Zamiast `gh`, `aws` i agentów używają atrap.

## Licencja

[MIT](LICENSE). Kod i ikony innych autorów są opisane w [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
