#!/usr/bin/env bash
# opencode-token-guard — script-run-Tier. Offline, zero-dep: läuft gegen das committete
# dist/ (kein npm install nötig, dist/index.js hat keine Runtime-Imports).
# Prüft die OpenCode-V2-Wiring (Plugin-Definition, Hooks, Events, Log-Datei).
# Exit != 0 bei Verstoß. Kein node → Skip (run-all bleibt grün ohne Tools).
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
PLUG="$HERE/../../plugins/opencode/opencode-token-guard"

if ! command -v node >/dev/null 2>&1; then
  echo "  - node not found — skipping opencode-token-guard wiring tests"
  exit 0
fi

echo "--- config-valid"
for f in "$PLUG"/dist/*.js "$PLUG"/tests/*.mjs; do node --check "$f"; done
echo "  dist + tests parse"

echo "--- script-run"
node --test "$PLUG"/tests/*.test.mjs
