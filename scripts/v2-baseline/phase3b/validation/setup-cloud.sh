#!/usr/bin/env bash
# V2-3B live validation — sandbox install + build (run in Docker Cloud only).
set -u
ROOT="${1:-$HOME/workspace/Commonplace-liveval}"
cd "$ROOT" || exit 2
echo "== pnpm install --frozen-lockfile =="
pnpm install --frozen-lockfile || exit 1
echo "== pnpm build =="
pnpm build || exit 1
echo "BUILD_OK root=$ROOT"
