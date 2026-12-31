# opencode-github-account

Pokazuje w OpenCode Desktop awatar aktywnego konta GitHub i pozwala przełączać się między kontami zalogowanymi w GitHub CLI (`gh`).

## Użycie

- Awatar i login są na dole menu bocznego. Gdy menu bocznego nie widać (karty u góry albo menu zwinięte), awatar jest w prawym górnym rogu.
- Kliknij go i wybierz konto. To samo robi polecenie **GitHub: przełącz konto** w palecie (`⌘⇧P`).
- W tym samym wierszu mogą mieć ikony inne wtyczki, np. `opencode-agent-updates` i `opencode-aws`.
- Zmiana zrobiona w terminalu (`gh auth switch`) pojawia się w aplikacji po około 2 sekundach.
- Nowe konto dodasz w terminalu przez `gh auth login`.

Interfejs jest po polsku albo po angielsku, zależnie od języka aplikacji.

## Co zmienia przełączenie

Przełączenie to `gh auth switch`, więc działa **na całym komputerze**, także w terminalu i w agentach, które właśnie pracują.

| | Zmienia się? |
|---|---|
| Polecenia `gh`: PR-y, issues, recenzje | Tak |
| `git push` i `git pull` przez HTTPS | Tak, jeśli git loguje się przez `gh` (`gh auth setup-git`) |
| `git push` i `git pull` przez SSH | Nie, decyduje klucz SSH |
| Autor commitów (`user.name`, `user.email`) | Nie, to ustawienie gita |

## Instalacja

Potrzebne: opencode 2.6.7 lub nowszy i `gh` z obsługą `gh auth status --json`.

Skopiuj `package.json`, `README.md`, `src` i `gui` do `~/.config/opencode/plugins/opencode-github-account/`. Desktop zapyta o zgodę na wtyczkę „GitHub account”.

Jeśli `gh` nie jest w PATH serwera, trzymaj plugin poza `plugins/` i podaj ścieżkę w `opencode.json`:

```json
{ "plugins": [{ "package": "/pełna/ścieżka/do/opencode-github-account", "options": { "gh": "/opt/homebrew/bin/gh" } }] }
```

## Bezpieczeństwo

Plugin nie prosi `gh` o tokeny i nigdzie ich nie zapisuje. Przełącza tylko na konta, które `gh` już zna. Awatary aplikacja pobiera z adresu, który podaje GitHub.

## Ograniczenia

- Gdy serwer ma ustawione `GH_TOKEN` lub podobną zmienną, konto wynika z niej i nie da się go przełączyć.
- Awatary z GitHub Enterprise Server mogą wymagać logowania. Wtedy widać pierwszą literę loginu.

## Rozwój

```sh
bun run typecheck
bun test
```
