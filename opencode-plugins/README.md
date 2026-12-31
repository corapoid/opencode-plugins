# opencode-plugins

Strona **Wtyczki** w menu bocznym OpenCode Desktop: wszystkie wtyczki, konektory (MCP) i umiejętności w jednym miejscu, z wyszukiwarką, przełącznikami i dodawaniem nowych.

## Użycie

- **Przełącznik** włącza i wyłącza pozycję od razu.
- **Kliknij wiersz**, żeby zobaczyć szczegóły: wersję, źródło, identyfikator i treść błędu.
- **`⋯` w wierszu**: aktualizacja, folder w Finderze, strona wtyczki, usunięcie.
- **`⋯` u góry**: sprawdzenie aktualizacji, folder wtyczek i plik konfiguracji.

## Dodawanie

**Dodaj** pozwala wskazać:

| Źródło | Przykład |
|---|---|
| repozytorium | `https://github.com/nazwa/repo`, `nazwa/repo`, `git@serwer:zespol/repo.git` |
| folder w repozytorium | `https://github.com/nazwa/repo/tree/main/packages/wtyczka` |
| pakiet npm | `@nazwa/wtyczka` |
| paczka | plik `zip`, `tgz` lub `tar`, także z linku |
| folder | dowolny folder na tym komputerze |

Najpierw zobaczysz, co jest w środku: nazwę, wersję, autora, co wtyczka robi i jakie pakiety zainstaluje. Do tego momentu nic się nie uruchamia ani nie instaluje.

- **Wtyczka z repozytorium lub npm** trafia do konfiguracji, a OpenCode sam ją instaluje i informuje o nowych wersjach.
- **Wtyczka z paczki, folderu lub podfolderu repozytorium** jest kopiowana do `~/.config/opencode/plugins/`. Nowszą wersję trzeba dodać ponownie, zastąpi starą.
- **Umiejętności** (foldery z `SKILL.md`, także z wtyczek Claude Code) są kopiowane do `~/.config/opencode/skills/`. Wybierasz, które. Poleceń, agentów i hooków z wtyczek Claude Code OpenCode nie użyje.

Wtyczka uruchamia kod z Twoimi uprawnieniami, więc dodawaj tylko te, którym ufasz.

## Usuwanie

Usunięte i zastąpione pliki trafiają do `~/.local/share/opencode/plugins-removed/`, skąd można je przywrócić. Wtyczka z repozytorium lub npm znika z konfiguracji.

## Ograniczenia

- Linki z hasłem lub tokenem są odrzucane. Prywatne repozytoria działają, jeśli git na tym komputerze ma do nich dostęp.
- Repozytorium z samymi źródłami, bez zbudowanego kodu, nie da się dodać z linku. Zwykle działa jego pakiet npm.
- Pakiety, których wtyczka potrzebuje, instalują się bez własnych skryptów. Nieliczne mogą przez to nie działać.
- Wtyczki dodane przez program, który uruchamia OpenCode, widać na liście bez przełącznika, bo nie ma ich w żadnym pliku.
- Strona **Rozszerzenia** w ustawieniach OpenCode zostaje, bo wtyczka nie może jej zastąpić.

## Co zmienia na dysku

Plik `~/.config/opencode/opencode.json` (lub `.jsonc`): listę `plugins`, włączenie konektorów w `mcp` i reguły umiejętności w `permissions`. Wtyczkę wpisaną w innym pliku, np. `~/.opencode/opencode.json` albo w konfiguracji projektu, wyłącza i usuwa właśnie w nim, bo tylko tam ma to skutek. Przed wyłączeniem wtyczki projektu strona pyta o zgodę. Reszta pliku i komentarze zostają bez zmian. Jeśli pliku nie da się odczytać, nic się nie zmienia.

## Własna wtyczka na liście

Nazwę, opis i ikonę strona bierze z `package.json`:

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

## Instalacja

Potrzebny jest opencode 2.6.7 lub nowszy. Skopiuj `package.json`, `README.md`, `src` i `gui` do `~/.config/opencode/plugins/opencode-plugins/`.

Ikony pochodzą z [Tabler Icons](https://tabler.io/icons) (MIT), a edytor konfiguracji z [jsonc-parser](https://github.com/microsoft/node-jsonc-parser) (MIT).

## Rozwój

```sh
bun run typecheck
bun test
```
