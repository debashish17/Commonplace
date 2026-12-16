#!/usr/bin/env bash
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
mkdir -p "$ROOT"
tar -xf "$HOME/workspace/consol-head.tar" -C "$ROOT" || exit 1
tar -xf "$HOME/workspace/consol-overlay.tar" -C "$ROOT" || exit 1
cd "$ROOT" || exit 2
find scripts/v2-baseline/phase4 -name '*.sh' -exec sed -i 's/\r$//' {} +
echo "== install =="
pnpm install --frozen-lockfile || exit 1
echo "== build server =="
pnpm --filter @office/server build || exit 1
echo "== port 2967 check =="
ss -ltnp 2>/dev/null | grep ':2967' || echo "2967 free"
curl -s -m 5 http://127.0.0.1:2567/health; echo
echo "SETUP_CONSOL_OK"
