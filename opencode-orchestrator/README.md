# opencode-orchestrator

Orkiestrator agentów dla [opencode](https://github.com/anomalyco/opencode), wzorowany na [agent-orchestrator](https://github.com/OrchestratorInc/agent-orchestrator). Podajesz cel, a orkiestrator dzieli go na zadania i uruchamia workerów. Każdy pracuje w osobnym git worktree, na swojej gałęzi, i kończy pull requestem.

## Co robi

- **Orkiestrator** planuje i rozdziela pracę. Sam nie edytuje plików, nie commituje i nie wypycha zmian.
- **Workery** zgłaszają, że skończyły, czekają albo utknęły. Worker, który zamilknie bez zgłoszenia, dostaje przypomnienie.
- **CI, komentarze i konflikty** wracają prosto do workera, który ma dany PR. Po 3 nieudanych próbach sprawa trafia do orkiestratora.
- **Recenzent** czyta PR bez prawa do zmian, publikuje recenzję na GitHubie i przekazuje uwagi workerowi.
- **Merge** zawsze wymaga Twojej zgody. Potem worktree jest usuwane, chyba że zostały w nim niezacommitowane albo niewypchnięte zmiany.
- **Tablica Orchestrator** w OpenCode Desktop to kanban, lista zadań z GitHuba i ustawienia etapów, po polsku albo po angielsku, zależnie od języka aplikacji.

## Instalacja

Potrzebne: opencode 2.6.7 lub nowszy, `git`, a do PR-ów zalogowane `gh`.

1. Skopiuj `package.json`, `README.md`, `src` i `gui` do `~/.config/opencode/plugins/opencode-orchestrator/`. opencode ładuje ten folder sam, bez `bun install` i bez wpisu w konfiguracji. Instalacja musi być globalna, bo worktree nie widzi niezacommitowanej konfiguracji projektu.
2. Uruchom ponownie opencode, jeśli `/orchestrate` się nie pojawi. Desktop zapyta o zgodę na panel „Orchestrator”.

Żeby zmienić opcje, trzymaj plugin poza `plugins/` i dodaj go w `~/.config/opencode/opencode.json`:

```json
{
  "plugins": [
    { "package": "/pełna/ścieżka/do/opencode-orchestrator", "options": { "maxRunning": 3 } }
  ]
}
```

## Użycie

- `/orchestrate <cel>` przekazuje cel orkiestratorowi. Możesz też wybrać agenta **Orchestrator** i pisać normalnie.
- `/fleet` wypisuje stan workerów w rozmowie, także w terminalu.
- W Desktop kliknij **Orchestrator** w menu bocznym, pod „Automatyzacje”. Tablica zajmie miejsce rozmowy, a menu zostanie widoczne, jak w Automatyzacjach. Zamyka ją przejście do sesji lub innego widoku.
- Polecenie **Orchestrator: pokaż lub ukryj tablicę** w palecie (`⌘⇧P`) pokazuje ją obok otwartej sesji, a bez sesji w okienku.

## Tablica

**Tablica** ma kolumny jak w agent-orchestratorze:

| Kolumna | Co w niej jest |
|---|---|
| Budowanie | Worker wykonuje zadanie, PR-a jeszcze nie ma |
| Walidacja | Szkic, CI w toku, poprawki po CI, konfliktach i recenzji albo trwająca recenzja agenta |
| Recenzja | PR czeka na człowieka |
| Gotowe do scalenia | Nic nie blokuje scalenia albo trwa kontrola końcowa |
| Zakończone | Scalone, zamknięte i zatrzymane (10 ostatnich) |

Żółta ramka oznacza, że worker stoi i czeka na Ciebie.

**Zadania** to issues z repozytorium projektu na GitHubie. „Uruchom” zakłada workera do zadania i łączy je z jego PR-em (`Fixes #numer`). Zgłosi się do orkiestratora z otwartej sesji, a gdy go nie ma, do ostatnio używanego albo nowego.

**Etapy** określają agenta i model dla każdego etapu, osobno w każdym projekcie:

| Etap | Kiedy działa | Bez ustawienia |
|---|---|---|
| Budowanie | Nowe zadanie i każde kolejne polecenie | Wbudowany worker, model orkiestratora |
| Walidacja | Poprawki po CI, konfliktach i recenzji | Jak w Budowaniu |
| Recenzja | Recenzja PR-a | Wbudowany recenzent, model orkiestratora |
| Gotowe do scalenia | Ostatni przegląd PR-a, tylko z włączoną „Kontrolą końcową” | Jak w Budowaniu |

Możesz wybrać dowolnego głównego agenta opencode, także własnego. Zachowuje swoje instrukcje, a ograniczenia wynikają z etapu: recenzent niczego nie zmieni, a worker niczego nie scali. Model podany przy tworzeniu workera ma pierwszeństwo przed etapami.

## Opcje

| Opcja | Domyślnie | Znaczenie |
|---|---|---|
| `publish` | `"pr"` | `"pr"`, `"draft"` albo `"branch"` (tylko lokalna gałąź, bez GitHuba) |
| `maxRunning` | `5` | Ilu workerów i recenzentów działa naraz w projekcie |
| `maxFixAttempts` | `3` | Ile razy worker poprawia ten sam rodzaj problemu; także limit automatycznych recenzji jednego PR-a |
| `stages` | `{}` | Agent i model etapów, np. `{"review": {"agent": "build", "model": "dostawca/model#wariant"}}`. Etapy: `building`, `validating`, `review`, `ready` |
| `autoReview` | `false` | Recenzuj każdy PR bez pytania |
| `finalCheck` | `false` | Kontrola końcowa, zanim PR zostanie uznany za gotowy |
| `orchestratorModel` | model sesji | `dostawca/model` albo `dostawca/model#wariant` |
| `mergeMethod` | `"squash"` | `"squash"`, `"merge"` albo `"rebase"` |
| `cleanup` | `true` | Usuwaj worktree po merge'u |
| `trustedBots` | `[]` | Loginy botów, których komentarze mają trafiać do workerów |
| `pollSeconds` | `30` | Co ile sekund sprawdzać PR-y |
| `branchPrefix` | `"fleet/"` | Początek nazw gałęzi |
| `gh` | `"gh"` | Ścieżka do GitHub CLI |

`stages`, `autoReview` i `finalCheck` to wartości początkowe. Po pierwszej zmianie w zakładce Etapy obowiązuje to, co ustawisz tam.

## Bezpieczeństwo

- Do workerów trafiają tylko komentarze osób z dostępem do repozytorium i botów z `trustedBots`. Obcy komentarz pod publicznym PR-em nie steruje agentem.
- Workery nie mogą scalać PR-ów ani używać `git push --force`. Poza tym mają uprawnienia z Twojej konfiguracji opencode, a prośby o zgodę widać na tablicy jako „Czeka na zgodę”.
- Treść zadania z GitHuba może napisać każdy. Worker dostaje ją jako opis, a nie polecenia, a przed uruchomieniem zadania od osoby bez prawa zapisu tablica Cię ostrzega.

## Ograniczenia

- Tylko GitHub i tylko sesje opencode. Nie uruchamia Claude Code, Codeksa ani innych agentów.
- Lokalne gałęzie zostają po merge'u.
- API paneli Desktop (kontrakt 1.22) jest eksperymentalne i może się zmienić z nową wersją aplikacji.

## Rozwój

```sh
bun run typecheck
bun test
```

`test/e2e.test.ts` uruchamia prawdziwy serwer opencode w osobnym katalogu domowym, ze skryptowanym modelem i podstawionym `gh`. Inną wersję opencode wskażesz zmienną `OPENCODE_BIN`.
