# redmine-notes-watch

`redmine-notes-watch.js` to sprawdzacz nowych notatek Redmine dla harmonogramu OpenChamber. Jest samodzielny (Node 18+, bez zależności), uruchamia się bez modelu i tylko czyta dane (wyłącznie GET do Redmine). Pierwsze uruchomienie zapisuje punkt wyjścia (baseline) i nic nie zgłasza; kolejne zgłaszają tylko nowe notatki z dzienników zadań.

Parametry: `--issues 17,18` (wymagane), `--state /ścieżka/stan.json` (wymagane), `--skip-own` (pomiń notatki właściciela klucza), `--no-private` (pomiń notatki prywatne), `--max-chars N` (domyślnie 1500, obcina treść notatki). Konfiguracja: `REDMINE_URL` (domyślnie `http://127.0.0.1:3001`) oraz `REDMINE_API_KEY` albo plik `REDMINE_API_KEY_FILE` (domyślnie `/home/levy52/.config/redmine-mcp-test/api-key`). Klucz nigdy nie jest wypisywany.

Kody wyjścia: `0` = wypisano nowe notatki (na stdout), `1` = nic nowego (stdout pusty), `2` = błąd argumentów albo sieci/HTTP (komunikat na stderr; stan bez zmian).

Przykład użycia jako `check` w harmonogramie OpenChamber (`schedule.create`):

```
node /home/levy52/src/redmine-mcp-dev/watch/redmine-notes-watch.js \
  --issues 17,18 --state /tmp/opencode/redmine-watch-state.json
```

Uwaga: skrypt wysyła wyłącznie zapytania GET i służy tylko do odczytu — nie tworzy, nie edytuje i nie usuwa niczego w Redmine.
