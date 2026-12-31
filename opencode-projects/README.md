# opencode-projects

Porządkuje projekty w menu bocznym OpenCode Desktop. Kliknięcie projektu otwiera czat, a obok niego sesje projektu i wszystko, co utworzyła otwarta sesja. Projekt może mieć wiele repozytoriów i własne instrukcje dla agentów.

## Użycie

- **Nowa sesja** na samej górze menu (także `⌘T`) zawsze zaczyna rozmowę bez projektu i bez panelu po prawej. Projekt możesz wybrać pod polem czatu.
- **Terminal** stoi w menu w miejscu **Strony głównej**. To jeden terminal całego okna, na dole, taki sam w każdym projekcie i na każdym ekranie. Szczegóły są niżej.
- **Prawy panel** zostaje taki, jak go zostawisz. Gdy go zamkniesz, kolejne projekty i sesje otwierają się bez niego, także po ponownym uruchomieniu aplikacji. Wraca przyciskiem w prawym górnym rogu.
- **Stronę główną** otworzysz z palety (`⌘⇧P`). Aplikacja nie pozwala wtyczkom usuwać swoich pozycji, więc wiersz jest zakryty.
- **Projekty** zastępują listę sesji aplikacji. Najwyżej są te, w których ostatnio coś się działo. Nagłówki sekcji się zwijają.
- **Kliknij projekt**: po lewej otwiera się jego ostatnia sesja, po prawej panel **Projekt**.
- **Najedź na projekt**: `+` zaczyna w nim nową sesję, a `⋯` otwiera menu: otwórz w edytorze, przypnij, zmień nazwę, ustawienia, ukryj.
- **Przypięte** są osobno, u góry. Kolejność zmienisz z menu projektu.
- **Bez projektu** zbiera rozmowy bez projektu. Pojawia się po pierwszej z nich.
- Kółko przy projekcie znaczy, że agent pracuje, żółta kropka, że czeka na Ciebie, a czerwona, że sesja skończyła się błędem.
- Dwa projekty o tej samej nazwie mają obok nazwę folderu, w którym leżą.
- Panel otworzysz też przez **Projekt: sesje i artefakty** w palecie (`⌘⇧P`).

W `⋯` obok nagłówka **Projekty** włączysz z powrotem listę sesji aplikacji i pokażesz ukryte projekty. Ukrycie niczego nie usuwa.

## Terminal

- Pokazuje i ukrywa go **Terminal** w menu, taka sama ikona w nagłówku sesji i skrót ⇧⌘J. Skrót zmienisz w ustawieniach skrótów.
- Ukrycie i przełączenie projektu niczego nie przerywa: powłoka i jej programy działają dalej.
- `+` otwiera kolejny terminal w folderze projektu z ekranu. Już otwarte zostają w swoich folderach.
- `×` albo `exit` kończy powłokę. Po ostatniej panel znika.
- Wysokość zmienisz, przeciągając górną krawędź.
- Zaznaczony tekst kopiuje menu pod prawym przyciskiem myszy. ⌘C tego nie robi, bo aplikacja nie mówi wtyczkom, co jest zaznaczone.
- ⌃\` nadal otwiera osobny terminal sesji, wbudowany w aplikację.

## Ustawienia projektu

Otworzysz je z `⋯` przy projekcie albo ikoną suwaków w panelu **Projekt**.

- **Ogólne**: nazwa, ikona i kolor, instrukcje dla agentów, przypięcie i ukrycie. Zapisuje się samo.
- **Repozytoria**: lista repozytoriów projektu.
- **Zaawansowane**: folder projektu.

## Repozytoria i instrukcje projektu

- **Instrukcje dla agentów** działają jak nadrzędny `AGENTS.md`: dostaje je każda sesja projektu, także w podfolderach, worktree i podagentach. Są zapisane w opencode, a nie w żadnym repozytorium.
- **Repozytoria**: podaj folder albo adres git. Każde może mieć krótki opis, który czytają też agenci.
- **Z czatu**: napisz np. „dodaj do projektu repo ~/kod/api” albo „usuń api z projektu”. Lista zmieni się dla tej sesji i wszystkich następnych.

Agent widzi przy każdym zapytaniu listę repozytoriów z folderami i opisami. Jeśli repozytorium ma `AGENTS.md` lub `CLAUDE.md`, dostaje też polecenie, żeby przeczytać go przed pracą. W czacie wskażesz repozytorium przez `@nazwa`.

- Sesje startują w głównym repozytorium. Zmiany w pozostałych nie trafiają do **Pokaż zmiany**, bo aplikacja porównuje tylko główne, ale pliki zapisane narzędziami agenta widać w artefaktach.
- Folder dodawany przez agenta wymaga Twojej zgody na dostęp, tak jak każdy folder poza sesją, chyba że w konfiguracji pozwalasz na wszystko. O zgodę opencode może zapytać też przy pierwszej pracy w dodanym repozytorium.
- Z adresu git powstaje kopia tylko do odczytu, odświeżana raz dziennie. Repozytorium do zmian najpierw sklonuj, a potem dodaj jego folder.
- Adresy z loginem lub tokenem są odrzucane, bo trafiłyby do modelu.
- Projekt złożony z samych repozytoriów zrobisz ze zwykłego folderu: otwórz go jako projekt i dodaj do niego repozytoria.

## Artefakty

| Grupa | Co w niej jest | Po kliknięciu |
|---|---|---|
| Opublikowane | artefakty opublikowane przez sesję, jeśli aplikacja ma je włączone | strona |
| Dokumenty i obrazy | m.in. Markdown, HTML, PDF, obrazy, pliki biurowe, CSV | Markdown od razu do czytania, reszta w karcie pliku |
| Pliki | pozostałe utworzone i zmienione pliki, z liczbą dodanych i usuniętych linii | karta pliku |
| Linki | PR-y i zgłoszenia, które agent utworzył albo podał w odpowiedzi | strona |

**Pokaż zmiany** otwiera porównanie w aplikacji.

## Ograniczenia

- HTML otwiera się jako kod, bo aplikacja nie pozwala wtyczkom otwierać podglądu stron. Podgląd włącza ikona oka w karcie pliku.
- Pliki utworzone tylko poleceniem w terminalu widać w projektach z gitem. W zwykłym folderze widać te, które agent zapisał swoimi narzędziami.
- Projekty bez ani jednej sesji są na liście tylko wtedy, gdy mają gita.
- Przy kartach u góry nie ma menu bocznego, więc nie ma też listy projektów. Panel otworzysz z palety.

## Instalacja

Potrzebny jest opencode 2.6.7 lub nowszy. Skopiuj `package.json`, `README.md`, `src` i `gui` do `~/.config/opencode/plugins/opencode-projects/`.

Wtyczka zapisuje w opencode instrukcje, listę repozytoriów, nazwę projektu i jego wygląd. Nie zmienia plików projektu. Sesje bez projektu mają własne puste foldery w `~/.local/share/opencode/scratch/`. Instrukcje, nazwy, opisy i ścieżki repozytoriów trafiają do modelu razem z czatem.

Terminal okna działa w programie wtyczki `src/shell.ts`, który przekazuje klawisze do Twojej powłoki. Jego gniazda leżą w `~/.local/state/opencode-projects/` i ma do nich dostęp tylko Twoje konto. To, co wpisujesz, nie trafia do modelu.

## Ikony

Ikony projektów pochodzą z [Tabler Icons](https://tabler.io/icons) (MIT).

## Rozwój

```sh
bun run typecheck
bun test
```
