/** Real Postgres acceptance replay; no provider calls. Uses isolated records. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import postgres from "postgres";
import { AskPlan } from "../../../packages/shared/src/api/v2/retrieval.js";
import { localSupabase } from "../../../apps/server/src/db/local.js";
import { createPostgresRepo } from "../../../apps/server/src/db/postgres.js";
import { createPostgresMemoryStore } from "../../../apps/server/src/memory/postgres.js";
import { askV2Question } from "../../../apps/server/src/ask/v2/pipeline.js";
import { resetContexts } from "../../../apps/server/src/ask/v2/context.js";

const saved = JSON.parse(await readFile(new URL("./meta-retrieval-dev.json", import.meta.url), "utf8"));
const example = saved.examples.find((row: { id: string }) => row.id === "dev-meta-02");
const plan = AskPlan.parse(example.planRaw);
const databaseUrl = process.env.DATABASE_URL ?? localSupabase().databaseUrl;
const admin = postgres(databaseUrl, { max: 1 });
const repo = createPostgresRepo(databaseUrl);
const store = createPostgresMemoryStore(repo);
const workspaceId = `retrieval-review-${randomUUID()}`;
const userId = randomUUID();
const accountId = randomUUID();
const projectId = randomUUID();
const meetingId = randomUUID();
const claims = { workspaceId, userId, name: "Retrieval reviewer" };
const text = String(example.doc.text);
const documentId = `${meetingId}:0`;
let created = false;
try {
  await admin`INSERT INTO workspaces (id, name) VALUES (${workspaceId}, 'Retrieval acceptance')`;
  created = true;
  await admin`INSERT INTO memberships (workspace_id, user_id, role) VALUES (${workspaceId}, ${userId}, 'member')`;
  await admin`INSERT INTO accounts (id, workspace_id, name, deal_stage, owner_id) VALUES (${accountId}, ${workspaceId}, 'Acme', 'Negotiation', ${userId})`;
  await admin`INSERT INTO projects (id, workspace_id, account_id, name, owner_id) VALUES (${projectId}, ${workspaceId}, ${accountId}, 'Acme Payments Integration', ${userId})`;
  await admin`INSERT INTO meetings (id, workspace_id, zone_id, started_at, transcript, summary, decisions) VALUES (${meetingId}, ${workspaceId}, 'review', ${Date.now()}, ${text}, 'Payment provider discussion', '[]')`;
  await store.upsertDocuments(claims, [{
    id: documentId, workspaceId, sourceType: "meeting", sourceId: meetingId,
    revision: 2, authority: "statement", text, speaker: null,
    startOffset: 0, endOffset: text.length, occurredAt: Date.now(), contentHash: "synthetic-review-v1",
  }]);
  await store.addLink!(claims, { workspaceId, meetingId, entityKind: "project", entityId: projectId, confidence: "explicit", source: "record-link" });
  const originalHits = await store.searchFts!(claims, "blocked", 30);
  const questionHits = await store.searchFts!(claims, example.question, 30);
  assert.equal(originalHits.length, 0);
  assert.equal(questionHits.length, 0);
  const outputs = [];
  for (const expanded of [false, true]) {
    resetContexts();
    const result = await askV2Question({
      repo, store, claims, question: example.question,
      llm: {
        extractMeeting: async () => ({}), answer: async () => ({}),
        plan: async () => ({ ...plan, searchQueries: expanded ? plan.searchQueries : [] }),
        answerV2: async () => ({ assertions: [] }),
      },
    });
    if (!expanded) assert.equal(result.kind, "abstained");
    else {
      assert.equal(result.kind, "answer");
      if (result.kind !== "answer") throw new Error("Expected meeting-only answer");
      const match = result.claims.find((claim) => claim.evidence.some((e) => e.sourceId === meetingId));
      assert.ok(match, "Final answer must cite the newly retrieved meeting");
      assert.equal(match.text, `Meeting statement: ${text}`);
      const ref = match.evidence.find((e) => e.sourceId === meetingId)!;
      assert.equal(ref.revision, 2);
      assert.equal(ref.authority, "statement");
      assert.equal(ref.excerpt, text);
      assert.equal(ref.startOffset, 0);
      assert.equal(ref.endOffset, text.length);
    }
    outputs.push({ expanded, result });
  }
  const artifact = { providerCalls: 0, planSource: "saved live Meta dev-meta-02", database: "real Postgres FTS", question: example.question, originalHits: originalHits.length, fullQuestionHits: questionHits.length, outputs };
  await writeFile(new URL("./meta-retrieval-postgres-result.json", import.meta.url), JSON.stringify(artifact, null, 2));
  console.log(JSON.stringify({ passed: true, originalHits: 0, fullQuestionHits: 0, without: outputs[0]!.result.kind, with: outputs[1]!.result.kind, providerCalls: 0 }));
} finally {
  if (created) await admin`DELETE FROM workspaces WHERE id = ${workspaceId}`;
  await repo.close();
  await admin.end();
  resetContexts();
}
