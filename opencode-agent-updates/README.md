# opencode-agent-updates

Pokazuje w OpenCode Desktop wersje agentów zainstalowanych na komputerze i pozwala je zaktualizować.

## Użycie

- **Ustawienia › Wersje agentów** (albo polecenie **Wersje agentów** w palecie, `⌘⇧P`): lista agentów, ich wersje i najnowsze dostępne.
- **Zaktualizuj** przy agencie albo **Zaktualizuj wszystkie**. Przed uruchomieniem widzisz dokładne polecenia i je potwierdzasz.
- Gdy są aktualizacje, pojawia się ikona z ich liczbą, która otwiera tę stronę. Z wtyczką `opencode-github-account` jest w wierszu konta GitHub, bez niej na dole menu bocznego.

Wersje sprawdzają się po starcie i co 6 godzin. **Sprawdź teraz** robi to od razu. Gdy sprawdzenie się nie uda, wtyczka ponawia je szybciej.

Jeśli agent nie poda wersji na czas, wtyczka bierze ją z nazwy folderu, w którym go zainstalowano. macOS potrafi przy pierwszym uruchomieniu dużego programu sprawdzać go ponad 20 sekund.

## Agenty

Claude Code, Codex, OpenCode CLI, GitHub Copilot CLI, Gemini CLI, Goose, Cursor Agent, Amp, Qwen Code i Crush. Na liście są tylko zainstalowane. Goose, Amp, Qwen Code i Crush mają zamiast logo pierwszą literę nazwy.

| Skąd jest agent | Najnowsza wersja | Aktualizacja |
|---|---|---|
| Homebrew | `brew info` | `brew upgrade` |
| npm, Bun, pnpm | rejestr npm | instalacja `@latest` tym samym programem |
| własny instalator | rejestr npm lub GitHub | aktualizator agenta, np. `claude update` |

Cursor Agent nie publikuje numeru najnowszej wersji, więc zamiast niego jest **Poszukaj aktualizacji**.

OpenCode CLI to osobny program z terminala. Desktop ma własną kopię i aktualizuje ją sam.

## Instalacja

Potrzebny jest opencode 2.6.7 lub nowszy. Skopiuj `package.json`, `README.md`, `src` i `gui` do `~/.config/opencode/plugins/opencode-agent-updates/`. Desktop zapyta o zgodę na wtyczkę „Agent updates”.

## Bezpieczeństwo

Interfejs wysyła do serwera tylko nazwę agenta. Polecenia są zapisane w pluginie i uruchamiane bez powłoki, jedno po drugim, najwyżej 15 minut każde. Samo sprawdzanie niczego nie instaluje; Homebrew może przy nim odświeżyć swoje listy.

## Rozwój

```sh
bun run typecheck
bun test
```
