# Phase 5 — production verification

Needs V2-G4, phase approval and owner-approved hosted configuration. Read
START_HERE.md, prior gate reports, ARCHITECTURE.md 12.3/12.4/12.7 and current
deployment docs. Old handoff URLs/configuration are historical until checked.
Parent V2-5A owns release docs, assigned CI/deployment configuration and security
regression tests. Product fixes get explicit ownership before editing.

### 5A.1 — local release checks and CI

Add CI using existing tools: typecheck/lint/unit/build, mandatory Postgres/RLS
tests and relevant e2e. Live evaluations are opt-in with controlled spend.
Exercise cross-workspace access, private data, source revocation, malicious
transcript instructions, stale jobs, rate limits and retry budgets.
Pass: CI fails when required DB coverage is missing; fixture mode needs no keys;
test failures are fixed in assigned product code, not weakened assertions.

### 5A.2 — migration and rollback rehearsal

Needs 5A.1. Prepare reviewable config/migration/backfill/index-rebuild instructions
and rehearse locally against an existing-schema database. Demonstrate recovery
from failed jobs and interrupted rebuilds. Document backward compatibility and
rollback data implications. Read-only hosted inspection is allowed; mutation
requires existing owner authorization. Pass: concrete deployment checklist and
rehearsal evidence. Real-team use requires real auth and persistent Postgres.

### 5A.3 — stronger review, authorised rollout and V2-G5

Needs 5A.2 and explicit hosted-change/deploy authorization. Stronger reviewer
checks security, migrations, recovery, benchmark claims and unresolved findings
before rollout. Owner approves the concrete result; deploy and run the two-browser
story, reconnect/reload and failure checks. Publish only sanitised benchmark
artifacts; preserve private repository/people-asset licence restrictions.
Pass: deployed version/config verified, full rehearsal, known limits, rollback
instructions and honest resume/demo claims. Stop at V2-G5; no implicit expansion
into guest access, CRM, SSO or other backlog work.
