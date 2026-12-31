# opencode-aws

Pokazuje w OpenCode Desktop konta AWS skonfigurowane na tym komputerze: na których masz aktywną sesję, na jak długo, i loguje do nich jednym kliknięciem.

## Użycie

- **Ikona AWS** na dole menu bocznego, obok konta GitHub, pokazuje liczbę aktywnych sesji. Żółknie, gdy któraś skończy się w ciągu 15 minut.
- **Kliknij ikonę**, żeby zobaczyć listę kont z czasem do końca sesji i przyciskiem **Zaloguj**.
- **Strzałki przy aktywnej sesji** logują ponownie, zanim się skończy.
- **Sprawdź w AWS** pyta AWS, czy sesje naprawdę działają. Bez tego wtyczka czyta tylko pliki na dysku.
- Ta sama lista jest w **Ustawienia → Konta AWS**, a w palecie (`⌘⇧P`) znajdziesz **Zaloguj do konta AWS**.

## Skąd są konta

Wtyczka nie ma własnej listy. Czyta `~/.aws/config`, `~/.aws/credentials`, `~/.aws/sso/cache` i `~/.saml2aws`.

| Profil | Jak się loguje |
| --- | --- |
| SSO | `aws sso login`, w przeglądarce. Jeśli wygasłą sesję da się jeszcze odnowić, obywa się bez niej |
| saml2aws | `saml2aws login`, z hasłem zapisanym przez saml2aws. Liczba do Authenticatora pojawia się na liście |
| Azure AD bez konta w saml2aws | `aws-azure-login`, jeśli jest zainstalowany |
| Rola przez inny profil | tak jak tamten profil |

Gdy profil ma i SSO, i saml2aws, wtyczka wybiera SSO, tak jak AWS CLI.

Jeśli trzeba wpisać hasło lub kod, pojawi się **Zaloguj w terminalu**. Otworzy to samo polecenie w terminalu sesji, a poza sesją skopiuje je do schowka.

## Czas do końca

- **Odnawia się sama** oznacza sesję SSO, którą AWS CLI przedłuża, dopóki jest używana. Czas obok dotyczy bieżącego tokenu. AWS nie podaje, kiedy skończy się samo odnawianie.
- Jeśli w `~/.aws/credentials` jest kopia kluczy sesji SSO, logowanie ją odświeża. Nowych profili wtyczka tam nie dopisuje.
- **Nie wiadomo** oznacza klucze bez zapisanego końca ważności. Sprawdzi je **Sprawdź w AWS**.

## Bezpieczeństwo

- Klucze i tokeny nie trafiają do okna aplikacji ani do modelu. Okno dostaje nazwy, numery kont, role i czasy.
- Wtyczka nie pyta o hasła i ich nie widzi.
- Programy działają bez powłoki i bez `AWS_PROFILE` oraz kluczy ze zmiennych środowiskowych.

## Opcje

`folders` (lista) zastępuje foldery, w których szukane są `aws`, `saml2aws` i `aws-azure-login`.

## Rozwój

`bun test` używa atrap `aws` i `saml2aws` w tymczasowym folderze domowym.

Znak AWS pochodzi z [AWS Toolkit](https://github.com/aws/aws-toolkit-vscode) (Apache 2.0) i jest znakiem towarowym Amazon.
