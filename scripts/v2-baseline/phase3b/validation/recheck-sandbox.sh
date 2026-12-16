#!/usr/bin/env bash
set -u
echo "--- demo health ---"
curl -s -m 5 http://127.0.0.1:2567/health; echo
echo "--- liveval ports (3816/5816 should be free) ---"
ss -ltnp 2>/dev/null | grep -E ':(3816|5816|3815|5815)' || echo "ports free"
echo "--- liveval processes (none expected) ---"
ps aux | grep -E 'live-run|preflight\.mjs|validation-server|diag-admission|bridge-watch|signer-watch' | grep -v grep || echo "none"
echo "--- leftover trees (none expected) ---"
ls -d "$HOME/workspace/Commonplace-liveval" "$HOME/workspace/liveval-clips" 2>/dev/null || echo "no liveval trees"
echo "--- disposable DBs (none expected) ---"
docker exec supabase_db_meta-virtual psql -U postgres -d postgres -At -c "SELECT datname FROM pg_database WHERE datname LIKE 'phase3b3_liveval%';" || true
echo "--- other sandbox node listeners (informational) ---"
ps aux | grep -E 'node .*Commonplace' | grep -v grep | head -5 || true
echo "RECHECK_DONE"
