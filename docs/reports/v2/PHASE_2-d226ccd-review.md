# Database preparation review — 2026-12-06

Status: preparation only. Real-Postgres acceptance remains blocked by connection access; no new product completion claimed.

The submission added five conditional Postgres tests but executed none against a real DB. Its prior `1 passed` was an empty availability placeholder. Reviewer removed that placeholder, so absent DB is now five skipped tests. Direct DATABASE_URL/DB_URL configuration now bypasses unrelated Supabase API-key requirements; explicitly configured but unreachable DB fails with a sanitized error. Test workspace cleanup registration now occurs immediately after creation so later setup failures do not orphan the workspace.

Report caveats: a direct Postgres connection does not require SUPABASE_ACCESS_TOKEN. Reachable expected count is five real tests, not six. This suite invokes the repo/pipeline directly, not authenticated HTTP/browser, despite the report's stubAuth reference. The first case has no assertion for state between the two approvals and does not establish initial capture. These remain acceptance gaps to finish when execution is available; prepared test descriptions are not verification.

Next prerequisite: access to an existing migrated test Postgres/Supabase DB or the resumed Docker cloud sandbox. Use isolated hist-* workspace records; no shared reset. Do not downgrade the gate to in-memory simply to call it passed. Local panel and clean-demo evidence at c71c891 remains valid. No paid calls, no ledger changes, no Phase 3 started.
