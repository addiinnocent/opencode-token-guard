# tests/opencode-token-guard

Zweiteiliges Plugin (TypeScript-Build `src/` → committetes `dist/`). Die Unit-Tests
liegen code-nah beim Build (`plugins/opencode/opencode-token-guard/tests/`); dieser
Ordner ist nur der Wrapper für die Auto-Discovery in `tests/run-all.sh`.

## Ausführen

```bash
bash tests/opencode-token-guard/run.sh   # nur dieses Plugin
bash tests/run-all.sh                    # gesamtes Repo
```

## Abdeckung (script-run-Tier)

`wiring.test.mjs` fährt das gebaute `dist/index.js` durch einen gefakten
OpenCode-V2-Plugin-Kontext (Hooks als Arrays, Event-Stream als Queue, Metrik- und
Log-Datei in einem Temp-Verzeichnis):

| Verhalten | Prüfung |
|---|---|
| Plugin-Definition | Default-Export ist `{ id: "token-guard", setup }` |
| Bash-Rationing | 9. einzelner `shell`-Aufruf wird abgelehnt, Metrik `blockedBashStreaks`; Verify-/Chained-Aufrufe setzen den Streak zurück |
| V1-Toolname | `bash` ist in V2 kein Shell-Aufruf mehr |
| Outside-Mutation | Redirect nach außen wird abgelehnt, projektintern erlaubt |
| Step-/Context-Budget | feuern je einmal; Offload-Ask je Nachricht |
| Dedupe | wiederholtes `session.step.ended` zählt einmal |
| Location-Filter | Events anderer Locations werden ignoriert |
| Cleanup | `setup`-Rückgabe bricht das Event-Abo ab |
| Warn-Log | landet neben der Metrik-Datei, `TOKEN_GUARD_LOG_PATH` verschiebt es |
| Bekannter Fehler | die Verify-Drossel feuert nie (gepinnt als Ist-Zustand) |

## Lücken

- Step-/Context-/Offload-Guards sind nur gegen den Fake-Kontext geprüft, nicht gegen
  einen laufenden OpenCode-Server.
- `dist/` wird hier nicht neu gebaut; nach Änderungen an `src/` muss
  `npm run build` im Plugin-Ordner laufen und `dist/` mitcommittet werden.
