# Persistent browser review — 2026-12-06

Status: NOT accepted; incomplete working tree and no completion report. No expensive browser rerun warranted for the current test because it does not implement the requested flow.

Concrete findings in e2e/persistent-history.spec.ts:
- Core approval and before/after assertions call repo.approveChange and askV2Question directly. Comments incorrectly call these HTTP. Browser screenshots query unrelated Acme data. This does not exercise the requested authenticated approval/Ask flow.
- twoUsers creates contexts only. The spec never performs sign-in; URL name is not Supabase authentication. Config sets client Supabase mode but does not explicitly set server AUTH_MODE=supabase.
- Hist workspace is deleted before final reload asks for Alpha; the test cannot demonstrate persistence of deleted data.
- Approvals happen at current Date.now but the as-of assertion expects an intermediate value in November. Controlled historical setup must actually establish the requested period.
- Setup adds existing seeded users to a second workspace without establishing how verified browser tokens select it. Repo claims in direct calls mask that mismatch.
- A new root postgres dependency was added despite explicit no-new-dependencies scope. Existing server package already owns DB access. Broad shared JSON import changes may be valid Node ESM compatibility but must be justified by a minimal actual necessity, not incidental import of server internals into browser tests.

Next: finish the same milestone with a fresh focused agent context, keep product scope fixed, remove direct-function substitution and unrelated dependency/workarounds. Preserve prior cloud/local accepted evidence. No paid model calls or release-gate claim.
