# 2026-11-28 — `opencode-token-guard`: Port auf OpenCode V2 (0.2.0)

## Anlass

Nach dem Upgrade auf OpenCode V2 (v2.3.0) lud das Plugin nicht mehr:
`PluginModule.LoadError: Plugin must export a default definition with an id and an
effect or setup function. (cause: SchemaError(Expected object at ["default"]))`.
V1-Plugin-Implementierungen laufen in V2 nicht; das stand so in der
Migrations-Doku. Das Plugin war damit seit dem Upgrade still abwesend — kein
Rationing, kein Outside-Block, ohne Fehlermeldung im Session-Alltag.

## Was geändert wurde

- `src/index.ts`: von der V1-Hook-Funktion (`async ({ client, directory }) => ({...})`)
  auf die V2-Definition `{ id: "token-guard", setup(ctx) }`; Hooks werden in `setup`
  über `ctx.tool.hook("execute.before" | "execute.after")` registriert, Events über
  `ctx.event.subscribe()`, Cleanup über die von `setup` zurückgegebene Funktion.
- `src/log.ts` (neu): `appendWarning`/`warnPath` — Warnungen landen in
  `~/.local/share/opencode/token-guard.log` (override `TOKEN_GUARD_LOG_PATH`).
- `package.json`: Version `0.2.0`, SDK `@opencode-ai/plugin ^1.18.15` →
  `@opencode/plugin ^2.3.0`, nur noch als Type-Import (kein Runtime-Import in `dist/`).
- `tests/wiring.test.mjs` + `tests/opencode-token-guard/` (Wrapper für `run-all.sh`):
  12 Tests gegen das gebaute `dist/index.js` durch einen gefakten Plugin-Kontext.
- README + `/token-guard`-Command: V2-Install, neue Log-Datei, Abschnitt „What
  changed in the V2 port".
- `guard.ts` und `metrics.ts` sind unverändert.

## Entscheidungen

- **Nicht nur den Export umformen.** Die V2-API weicht an vier Stellen von V1 ab,
  jede hätte ein „lädt, tut aber nichts"-Plugin ergeben:
  1. Das Shell-Tool heißt in V2 `shell`, nicht `bash`.
  2. `message.updated` / `message.part.updated` gibt es nicht mehr →
     `session.step.ended` (Step- und Context-Budget) und `session.text.ended`
     (Offload-Text, landet vor dem Step-Event).
  3. `client.app.log` entfällt, und der Background-Service verwirft `console`-Ausgabe
     (geprüft: keine Plugin-Zeile in `opencode.log`) → eigene Log-Datei.
  4. V2 startet eine Plugin-Instanz je Location, und jede sieht den Event-Stream
     aller Sessions (gemessen: 4 Instanzen, 4× dasselbe Event) → Filter auf
     `event.location.directory === ctx.location.directory`.
- **`Plugin.define` nur im Typ.** `define` ist eine Identitätsfunktion; der
  Type-Import hält `dist/index.js` frei von Runtime-Abhängigkeiten, damit die Tests
  und der lokale Shim ohne `npm install` laufen.
- **`tokens.input` ist pro Step**, nicht kumulativ (gemessen: 544 / 9597 / 144 / 42).
  Context = `input + cache.read + cache.write`, wie bisher.
- **Verhalten unverändert**: `guard.ts` bewusst nicht angefasst, damit der Paritätstest zum
  Claude-Code-Port (PR #82) grün bleibt.
- **Tests beim Plugin** (`<plugin>/tests/`), da `tests/token-guard/` erst mit PR #82
  auf `main` kommt; der Top-Level-Ordner ist nur der Auto-Discovery-Wrapper
  (Konvention „zweiteiliges Plugin").

## Learnings

- Das Plugin hat beim Umräumen zweimal meine eigenen Shell-Aufrufe blockiert
  (`cd <ausserhalb> && … 2>&1`, Heredoc + `cd`): der Outside-Guard funktioniert —
  und macht Arbeiten in anderen Repos zu einer Übung in `workdir`-Parametern.
- Heißer Reload lädt das Plugin im laufenden Service neu (Watcher auf dem Shim und
  auf `dist/`). Ein Debug-Build mit `console.info` ist deshalb unsichtbar; eine
  temporäre Datei war der einzige Kanal.
- `@opencode/plugin` 2.3.0 exportiert `Context` nicht benannt; der Typ liegt unter
  `SDK.Plugin.Plugin`.

## Follow-ups

- Die drei bekannten Fehler bleiben (Verify-Drossel feuert nie — jetzt als
  KNOWN-BUG-Test gepinnt; `cd /tmp` gilt als Verlassen des Projekts; Offload-Lücken).
  Der Fix der Verify-Drossel ist eine Zeile in `guard.ts` und braucht die Spec aus #82.
- Step-/Context-/Offload-Guards sind nur gegen den Fake-Kontext geprüft; ein Live-Check
  gegen den laufenden Server steht aus.
- npm-Publish von `0.2.0` (Package war noch nie veröffentlicht, Login nötig).
- `opencode-mode-model` lädt ebenfalls nicht (`dist/` fehlt) — eigener PR.
