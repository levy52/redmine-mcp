# redmine-notes-watch

`redmine-notes-watch.js` to sprawdzacz nowych notatek i zdarzeń Redmine dla harmonogramu OpenChamber. Jest samodzielny (Node 18+, bez zależności), uruchamia się bez modelu i tylko czyta dane (wyłącznie GET do Redmine). Pierwsze uruchomienie zapisuje punkt wyjścia (baseline) i nic nie zgłasza; kolejne zgłaszają tylko nowe notatki z dzienników zadań oraz (z `--assigned-to-me`) przepisanie zadania na właściciela klucza.

Parametry:

- `--issues 17,18` (wymagane) — lista numerów zadań.
- `--state /ścieżka/stan.json` (wymagane) — plik stanu.
- `--skip-own` — pomiń notatki i zdarzenia właściciela klucza.
- `--no-private` — pomiń notatki prywatne.
- `--max-chars N` — domyślnie 1500, obcina treść notatki.
- `--assigned-to-me` — oprócz notatek zgłaszaj także journal ze zmianą przypisania (`assigned_to_id`) na właściciela klucza, nawet bez notatki; autora filtruje `--skip-own`.
- `--from-journal N` — dla zadań bez wpisu w stanie ustaw baseline `lastJournalId = N` zamiast bieżącego maksimum i od razu zgłoś journale o `id > N`; używane, gdy harmonogram rusza po pojawieniu się odpowiedzi. Dozwolone jest też `0` (zadanie bez journali w chwili tworzenia pilnowania).
- `--env-file ŚCIEŻKA` — wczytaj `REDMINE_URL=` i `REDMINE_API_KEY=` z pliku (opcjonalnie `export `, wartości w cudzysłowie), tylko gdy odpowiednie zmienne środowiskowe nie są ustawione. Klucz nigdy nie jest wypisywany.

Wykrywanie zamknięcia: jeśli zadanie ma status z `is_closed`, skrypt raz wypisuje linię o zamknięciu i zapisuje `closedReported: true`; kolejne uruchomienia przestają to zadanie odpytwać.

Konfiguracja: `REDMINE_URL` (domyślnie `http://127.0.0.1:3001`) oraz `REDMINE_API_KEY` albo plik `REDMINE_API_KEY_FILE` (domyślnie `/home/levy52/.config/redmine-mcp-test/api-key`).

Kody wyjścia: `0` = wypisano nowe zdarzenia (na stdout), `1` = nic nowego (stdout pusty), `2` = błąd argumentów, pliku env/klucza, zapisu stanu albo sieci/HTTP (komunikat na stderr; stan bez zmian).

Przykład użycia jako `check` w harmonogramie OpenChamber (`schedule.create`) — kontener testowy:

```
node /home/levy52/src/redmine-mcp-dev/watch/redmine-notes-watch.js \
  --issues 17,18 --state /tmp/opencode/redmine-watch-state.json
```

Przykład `check` dla produkcji:

```
node /home/levy52/src/redmine-mcp-dev/watch/redmine-notes-watch.js \
  --env-file /home/levy52/.config/redmine-mcp/env --issues 67286 --skip-own --assigned-to-me --state /home/levy52/.local/state/redmine-watch/prod-67286.json
```

Uwaga: skrypt wysyła wyłącznie zapytania GET i służy tylko do odczytu — nie tworzy, nie edytuje i nie usuwa niczego w Redmine.

## Rejestr pilnowań (rozszerzenie OpenChamber)

Pilnowania trwają przez restart laptopa i OpenChambera, bo należą do rozszerzenia `redmine-issues` (usługa `openchamber-extension/service/main.js`). Rejestr to katalog `~/.local/state/redmine-watch/watches` (nadpisywalny zmienną `REDMINE_WATCH_DIR`), jeden plik JSON na pilnowanie: `<issueId>-<sessionId>.json`, stan skryptu obok w `<issueId>-<sessionId>.state.json`, stan usługi w `<issueId>-<sessionId>.service.json`. Zamknięte pilnowania trafiają do `done/`.

Dodanie pilnowania z panelu rozszerzenia (**Pilnowane zadania → wybór zadania i sesji → Pilnuj**): panel woła `POST /watches` w usłudze, a usługa sama odczytuje GET-em maksymalny identyfikator journala zadania i zapisuje ten sam format pliku. Ręcznie (nadanie zlecenia agentowi):

```sh
node /home/levy52/src/redmine-mcp-dev/watch/redmine-watch-add.js \
  --issue 67286 --session "$OPENCODE_SESSION_ID" \
  --from-journal 643659 --env-file /home/levy52/.config/redmine-mcp/env
```

Opcje pomocnika: `--flag --no-private` (powtarzalne; domyślnie `--skip-own --assigned-to-me`), `--list`, `--remove --issue N --session ses_...`. Błędne argumenty kończą się kodem 2. Duplikat tego samego issue i sesji nadpisuje plik bez błędu. Pomocnik nie wypisuje kluczy.

Usługa rozszerzenia sprawdza rejestr przy starcie i co 5 minut (`REDMINE_WATCH_INTERVAL_MS` do testów), uruchamia `watch/redmine-notes-watch.js` (timeout 60 s) i wysyła wynik przez `sessions.send` do sesji z pliku pilnowania. Utrzymuje też znacznik „czeka na klienta #<id>” przy sesji na pasku bocznym (`marks`); kasuje go po usunięciu pilnowania albo zamknięciu zadania i ustawia ponownie wszystkie aktywne po restarcie usługi. Gdy wysłanie się nie uda, stan skryptu jest przywracany, żeby zgłoszenie wróciło w kolejnym cyklu. Po 3 kolejnych błędach (kod 2 lub błąd uruchomienia) usługa raz wysyła prompt o błędzie. Gdy plik stanu nie parsuje się jako JSON, skrypt sam się naprawia: przenosi go do `<stan>.uszkodzony-RRRR-MM-DD` (kolejny tego dnia z sufiksem), wypisuje ostrzeżenie na stderr i traktuje stan jak pusty, więc zgłasza zaległe zdarzenia zamiast kończyć błędem.

Wszystko jest tylko do odczytu: jedyne żądania do Redmine to GET. Po aktualizacji rozszerzenia użytkownik zatwierdza nowe uprawnienia (`sessions`, `marks`) w OpenChamber: **Settings → Extensions → Update**.
