#!/usr/bin/env bash
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
mkdir -p "$ROOT/validation-exchange/markers" "$ROOT/validation-exchange/grants"
rm -f "$ROOT/validation-exchange/grants/grants.json"
printf '%s' '{"sessionId":"live:dry-test-session","zoneId":"project_room","runId":"drytest1"}' > "$ROOT/validation-exchange/markers/session.json"
echo "dry marker written"
