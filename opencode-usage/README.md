# opencode-usage

Pokazuje w OpenCode Desktop, ile limitu subskrypcji już zużyto: dla modelu wybranego w czacie i dla wszystkich skonfigurowanych dostawców.

## Użycie

- **Pierścień** obok nazwy modelu pokazuje limit, który ten model wyczerpie najszybciej. Od 75% jest żółty, od 90% czerwony.
- **Kliknięcie** otwiera szczegóły: wszystkie limity tego dostawcy i czas ich odnowienia.
- **„Zużycie u wszystkich dostawców”** na dole okienka otwiera zakładkę **Zużycie** w panelu bocznym. W nowym, jeszcze pustym czacie panelu nie ma, więc widok otwiera się w oknie.
- To samo robi polecenie **Zużycie: wszyscy dostawcy** w palecie (`⌘⇧P`).

Dane odświeżają się po każdej odpowiedzi modelu, po zmianie dostawcy i co 3 minuty, gdy okno jest widoczne. Interfejs jest po polsku albo po angielsku.

## Skąd są dane

| Dostawca | Źródło |
|---|---|
| Claude Agent | Claude Code (`claude`) na serwerze, bez wysyłania promptu |
| Anthropic (logowanie OAuth) | `api.anthropic.com/api/oauth/usage` |
| OpenAI, „Sign in with ChatGPT” | Codex CLI (`codex app-server`), zalogowany na to samo konto |
| OpenAI (starsze logowanie OAuth) | `chatgpt.com/backend-api/wham/usage` |
| GitHub Copilot | `api.github.com/copilot_internal/user` |
| LLM Gateway | `api.llmgateway.io/v1/key` |
| LiteLLM | `/key/info` Twojego proxy |
| OpenCode Console i Go | serwer opencode |

Pozostali dostawcy są na liście z informacją, że nie podają limitów. Klucze API OpenAI i Anthropic nie mają limitów subskrypcji.

Adresy Anthropic, ChatGPT i Copilot oraz zapytanie do Claude Code nie są oficjalnie udokumentowane, więc mogą się zmienić.

## Instalacja

Potrzebny jest opencode 2.6.7 lub nowszy. Skopiuj `package.json`, `README.md`, `src` i `gui` do `~/.config/opencode/plugins/opencode-usage/`. Desktop zapyta o zgodę na wtyczkę „Subscription usage”.

Jeśli `claude` albo `codex` jest w nietypowym miejscu, trzymaj plugin poza `plugins/` i podaj ścieżki w `opencode.json`:

```json
{ "plugins": [{ "package": "/pełna/ścieżka/do/opencode-usage", "options": { "claude": "/ścieżka/claude", "codex": "/ścieżka/codex" } }] }
```

## Bezpieczeństwo

Klucz lub token trafia tylko do dostawcy, do którego należy, i nigdy do interfejsu ani na dysk. Loginów Claude Code i Codex plugin nie czyta: pyta same programy. Jednego dostawcę odpytuje najwyżej raz na 10 sekund, a gdy ten poprosi o przerwę, czeka 5 minut.

## Rozwój

```sh
bun run typecheck
bun test
```
