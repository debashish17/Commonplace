#!/usr/bin/env bash
set -u
# Remove only this task's sandbox trees/files. Shared demo untouched.
rm -rf "$HOME/workspace/Commonplace-liveval" "$HOME/workspace/liveval-clips"
rm -f "$HOME"/workspace/liveval-*.tar "$HOME"/workspace/liveval-*.log "$HOME"/workspace/liveval-*.sh "$HOME"/workspace/liveval-*.pid "$HOME"/workspace/liveval-help.sh "$HOME"/workspace/liveval-mailbox-test.pid
curl -s -m 5 http://127.0.0.1:2567/health; echo
ps aux | grep -E 'live-run|preflight|validation-server|diag-admission' | grep -v grep || echo "no liveval procs"
docker exec supabase_db_meta-virtual psql -U postgres -d postgres -At -c "SELECT datname FROM pg_database WHERE datname LIKE 'phase3b3_liveval%';" || true
echo "CLEANUP_OK"
