#!/usr/bin/env bash
set -u
rm -rf "$HOME/workspace/Commonplace-liveval" "$HOME/workspace/liveval-clips"
rm -f "$HOME"/workspace/consol-*.tar "$HOME"/workspace/consol-*.sh "$HOME"/workspace/liveval-*.tar "$HOME"/workspace/liveval-*.log "$HOME"/workspace/liveval-*.sh "$HOME"/workspace/liveval-help.sh
curl -s -m 5 http://127.0.0.1:2567/health; echo
ps aux | grep -E 'sustained-office|validation-server' | grep -v grep || echo "no consol procs"
docker exec supabase_db_meta-virtual psql -U postgres -d postgres -At -c "SELECT datname FROM pg_database WHERE datname LIKE 'phase4_recovery_%';" || true
echo "CLEANUP_CONSOL_OK"
