import { randomUUID } from 'node:crypto';
import { localSupabase } from '../../../apps/server/src/db/local.js';
import { createPostgresRepo } from '../../../apps/server/src/db/postgres.js';
import { SqlJobBackend } from '../../../apps/server/src/indexing/sql.js';
import { createPostgresMemoryStore } from '../../../apps/server/src/memory/postgres.js';
import { recordDocument } from '../../../apps/server/src/memory/documents.js';
const repo = createPostgresRepo(localSupabase().databaseUrl);
const ws = `repair-review-${randomUUID()}`;
const userId = randomUUID();
try {
  await repo.withService(async tx => {
    await tx`INSERT INTO workspaces (id, name) VALUES (${ws}, 'review probe')`;
    await tx`INSERT INTO memberships (workspace_id,user_id,role) VALUES (${ws},${userId},'member')`;
  });
  const backend = new SqlJobBackend(repo);
  const input = () => ({id:randomUUID(),sourceId:randomUUID(),sourceType:'meeting' as const,revision:1,contentHash:'probe',modelKey:'fake-1'});
  await backend.enqueue(ws,input());
  const first = (await backend.claim(ws,'expired-owner',Date.now()))!;
  const expiredCompletionAccepted = await backend.complete(first,first.leaseUntil!+1);
  await backend.enqueue(ws,input());
  let job = (await backend.claim(ws,'crash-0',Date.now()))!;
  for(let i=1;i<=5;i++) job = (await backend.claim(ws,`crash-${i}`,job.leaseUntil!+1))!;
  const store = createPostgresMemoryStore(repo);
  const claims = {workspaceId:ws,userId,name:'review'};
  const source = randomUUID();
  await store.upsertDocuments(claims,[{...recordDocument(ws,'meeting',source,1,'statement','original'),id:'old-chunk'}]);
  await store.deleteDocuments(claims,source);
  await store.upsertDocuments(claims,[{...recordDocument(ws,'meeting',source,2,'statement','deleted source resurrected'),id:'new-chunk'}]);
  console.log(JSON.stringify({expiredCompletionAccepted,attemptsAfterCrashReclaims:job.attempts,maxAttempts:job.maxAttempts,liveChunksAfterDeletion:(await store.documents(claims)).length}));
} finally {
  await repo.withService(async tx => {await tx`DELETE FROM workspaces WHERE id=${ws}`;});
  await repo.close();
}

