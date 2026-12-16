# V2 baseline evidence

The baseline source is local tag `v2-baseline-d6ed27f`, commit `d6ed27f209876b8f003cf6d3c7b2786402530518`.
The original roadmap and implementation-plan files were untracked when work began and are not included in that source tag.

## Reproduce inventory

From the repository root on Node 22.23.5:

```powershell
node --experimental-strip-types scripts/v2-baseline/inventory.ts
```

The TypeScript script uses only Node built-ins and Git. It writes selected hardware/toolchain metadata, source identity, worktree paths and hashes of the lockfile and original demo. It does not inspect environment files or secrets. This command does not run application tests or measure performance.

## Baseline verification sequence

1. Complete `pnpm install --frozen-lockfile` with the project's declared package manager. Do not regenerate the lockfile to work around installation failures.
2. Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build`; record exit codes and required-suite skips separately.
3. Install the permitted Playwright browser using `npx playwright install chromium`, then run `pnpm test:e2e`. The existing runner gives the original demo, office-life and receipts specs separate fresh stacks.
4. Run the local application in dev-auth, in-memory, fixture mode with provider keys unset in the child process. Do not read or print secret values. Verify two-player join, approval propagation, receipts and unsupported-question abstention.
5. With Docker/local Supabase available, verify database suites execute, including workspace and private-note isolation. Probe installed/available vector extension versions through a local database connection; do not infer extension support from a hosted product's name.
6. Sample multiplayer CPU/memory/network/tick behaviour under a documented client count. Sample visible-browser rendering at a specified viewport and scene after warm-up. Record browser, GPU renderer, sample length and foreground state. Headless software rendering is not a GPU benchmark.

## Test coverage requiring explicit environment checks

Source inspection found conditional database suites in server `db/postgres.test.ts`, `db/seed.test.ts`, `http/integration.test.ts`, `notes/postgres.test.ts`, `board/postgres.test.ts`, `bookings/postgres.test.ts` and `bookings/meeting-agenda.test.ts`. Web `api/http.contract.test.ts` also requires its live-stack opt-in. Missing prerequisites must remain unverified rather than being counted as passes.

## Source findings to carry into later packages

- Decision classification drops entity scope; retrieval includes workspace-wide meetings (`ask/classify.ts`, `ask/retrieve.ts`).
- Ask checks citation ID membership, not whether a claim follows from the cited content (`ask/pipeline.ts`).
- Approval locks the proposal but does not compare its expected values with the current target before applying it. Audit `before` is copied from the proposal (`db/postgres.ts`, `db/repo.ts`). Runtime concurrency tests remain necessary.
- Receipts correlate audit rows indirectly by action/table/values, rather than a stored change ID (`receipts/compose.ts`).
- Existing audit history does not provide a demonstrated complete historical snapshot boundary. Historical reconstruction must not assume completeness.

See `../../reports/V2-0A.md` for the current checkpoint and blockers. No benchmark or quality score is implied by these source findings.

## Reproduce the V2-0B eval baseline (deterministic, no live calls)

From the repository root with provider keys unset (bare `pnpm` may be
absent; prepend the Codex fallback shim dir if so):

```powershell
pnpm --filter @office/server exec vitest run src/eval/
pnpm --filter @office/server exec tsx src/eval/generate.ts
pnpm --filter @office/server exec tsx src/eval/evaluate.ts
```

This regenerates `corpus.json`, `questions.json`, `labels.json`,
`corpus-manifest.json` (scorer `v0-corpus-4`, corpus `e2ea3fea…`, seed
`20261127`) and `baseline.json` (original pipeline via `FixtureLlm(fixtureAnswer)` +
`EvalRepo`). The high-level `pnpm test` / `test:e2e` flows above are
unchanged; do not edit the Acme demo or pipeline to raise scores.
Superseded v0 artifacts (`b2c99b36…`) are under `archive/v0-corpus-1/`;
v0-corpus-2 under `archive/v0-corpus-2/`, v0-corpus-3 under `archive/v0-corpus-3/`.

Current scores distinguish retrieval/citation measurements from fixture phrase
matching. `fixtureFactMatchRate` requires complete ordered fact phrases and their
evidence; it preserves task numbers and rejects swapped owners. It is deliberately
conservative: paraphrases may fail and extra narrative claims are not certified.
`factualSupport` and `answerableSuccess` are null until judged; do not compare the
older token-based support percentages with semantic quality targets. The stronger
injection regression verifies a prohibited canary stays out of the fixture answer
and citations belong to the question workspace, with failing negative controls.
Live-model resistance, database enforcement and conversational support are still
unverified or known baseline limitations, not claims made by this fixture run.
