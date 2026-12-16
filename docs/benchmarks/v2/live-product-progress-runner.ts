import { readFile, writeFile } from 'node:fs/promises';
import { MetaLlm } from '../../../apps/server/src/llm/meta.js';
import { buildCorpus } from '../../../apps/server/src/eval/corpus.js';
import { EvalRepo } from '../../../apps/server/src/eval/repo.js';
import { ingestCorpus } from '../../../apps/server/src/eval/v2run.js';
import { askV2Question } from '../../../apps/server/src/ask/v2/pipeline.js';
import { resetContexts, clearContext } from '../../../apps/server/src/ask/v2/context.js';

const model = 'muse-spark-1.3-contributor';
const key = process.env.LLM_API_KEY;
if (!key) throw new Error('LLM_API_KEY missing');
const ledgerPath = new URL('./meta-live-ledger.json', import.meta.url);
let ledger: any;
try { ledger = JSON.parse(await readFile(ledgerPath,'utf8')); } catch { throw new Error('Spend ledger unavailable; refusing paid calls'); }
if (!Array.isArray(ledger.attempts) || ledger.authorizedUSD !== 20 || !Number.isFinite(ledger.reservedUSD)) throw new Error('Invalid spend ledger; refusing paid calls');
let attempts = ledger.attempts ?? [];
const startAttempts = attempts.length;
const authorizedUSD = 20;
const reservationPerAttemptUSD = 0.1;
const maxNewAttempts = 20; // task cap
const maxPerTaskUSD = 2;
const maxAllowedAttempts = Math.min(maxNewAttempts, Math.floor(maxPerTaskUSD / reservationPerAttemptUSD));
const maxElapsedMs = 15*60*1000;
const experimentStart = Date.now();
const saveLedger = () => writeFile(ledgerPath, JSON.stringify({ model, authorizedUSD, reservationPerAttemptUSD, reservedUSD: attempts.length*reservationPerAttemptUSD, attempts }, null, 2));
await saveLedger();
const nativeFetch = globalThis.fetch;
const transport: typeof fetch = async (url, options) => {
  if (new URL(String(url)).origin !== 'https://api.meta.ai') throw new Error('Unexpected origin');
  const body = JSON.parse(String(options?.body));
  if (body.model !== model || body.tools?.length) throw new Error('Unexpected model/tools');
  body.max_tokens = 2000;
  const serialized = JSON.stringify(body);
  const bytes = Buffer.byteLength(serialized,'utf8');
  if (bytes > 100000) throw new Error('byte cap');
  if (attempts.length*reservationPerAttemptUSD >= authorizedUSD) throw new Error('dollar ceiling');
  if (attempts.length - startAttempts >= maxAllowedAttempts) throw new Error('20 new attempts limit');
  if (Date.now() - experimentStart >= maxElapsedMs) throw new Error('15min limit');
  const attempt:any = { bytes };
  attempts.push(attempt);
  await saveLedger();
  const start = Date.now();
  try {
    const resp = await nativeFetch(url, { ...options, body: serialized, signal: options?.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(45000)]) : AbortSignal.timeout(45000) });
    attempt.status = resp.status;
    const data = await resp.clone().json().catch(()=>null) as any;
    if (data?.usage) attempt.usage = data.usage;
    if (!resp.ok) attempt.error = String(data?.error?.message ?? 'Provider error').replaceAll(key,'[REDACTED]').slice(0,1200);
    return resp;
  } catch(e){ attempt.error=(e as Error).name; throw e; } finally { attempt.ms=Date.now()-start; await saveLedger(); }
};
const adapter = new MetaLlm({ apiKey:key, baseURL:'https://api.meta.ai/v1', model, maxRetries:0, fetch: transport });
const trace:unknown[]=[];
const llm = {
  plan: async (input:any)=>{ try{ const r=await adapter.plan({...input, maxOutputTokens:2000}); trace.push({stage:'plan', result:r}); return r;} catch(e){ trace.push({stage:'plan', error:(e as Error).name}); throw e; } },
  answerV2: async (input:any)=>{ try{ const r=await adapter.answerV2({...input, maxOutputTokens:2000}); trace.push({stage:'assertions', result:r}); return r;} catch(e){ trace.push({stage:'assertions', error:(e as Error).name}); throw e; } },
};
const spec = JSON.parse(await readFile(new URL('./answer-usefulness.json', import.meta.url),'utf8'));
// Use a bounded subset to stay within 20 attempts: pick 6 dev questions that previously had extra
const subsetIds = ['u-01','u-02','u-03','u-04','u-05','u-08'];
const questions = spec.questions.filter((q:any)=>subsetIds.includes(q.id));
const corpus = buildCorpus();
const repo = new EvalRepo(corpus);
const output = new URL('./live-product-progress-results.json', import.meta.url);
const records:any[]=[];
resetContexts();
for(const q of questions){
  if(Date.now()-experimentStart >= maxElapsedMs) break;
  if(attempts.length - startAttempts >= maxAllowedAttempts) break;
  const claims = { workspaceId: q.workspaceId, userId: q.actorId, name: corpus.people.find((p:any)=>p.id===q.actorId)!.name };
  // Isolate conversation state per comparison mode: deterministic and live must not share actor context
  // Review 78ec10c noted shared context contaminated comparison; reset separately for each mode.
  clearContext(q.actorId, q.workspaceId);
  const detStore = await ingestCorpus(corpus, claims);
  if(q.id === 'u-09'){
    await askV2Question({ repo, store: detStore, claims, question: 'What changed for Initech Core since last month?', now: Date.parse('2026-12-01T12:00:00Z') });
    clearContext(q.actorId, q.workspaceId);
    // re-seed after clear for actual question's prior context? u-09 needs its seeded history isolated
    const reseed = await ingestCorpus(corpus, claims);
    await askV2Question({ repo, store: reseed, claims, question: 'What changed for Initech Core since last month?', now: Date.parse('2026-12-01T12:00:00Z') });
  }
  const traceStart = trace.length; const callStart = attempts.length;
  const start = Date.now();
  const det = await askV2Question({ repo, store: detStore, claims, question: q.question, now: Date.parse('2026-12-01T12:00:00Z'), priorTurns: q.priorTurns });
  // Live mode isolated: fresh context and fresh store, no bleed from deterministic
  clearContext(q.actorId, q.workspaceId);
  const liveStore = await ingestCorpus(corpus, claims);
  if(q.id === 'u-09'){
    await askV2Question({ repo, store: liveStore, claims, question: 'What changed for Initech Core since last month?', now: Date.parse('2026-12-01T12:00:00Z') });
  }
  const live = await askV2Question({ repo, store: liveStore, claims, question: q.question, llm: llm as any, now: Date.parse('2026-12-01T12:00:00Z'), priorTurns: q.priorTurns });
  records.push({ id: q.id, question: q.question, det: { kind: det.kind, answer: (det as any).answer, claims: (det as any).claims?.length }, live: { kind: live.kind, answer: (live as any).answer, claims: (live as any).claims?.length }, ms: Date.now()-start, providerCalls: attempts.length - callStart, trace: trace.slice(traceStart), expected: q.expected });
  await writeFile(output, JSON.stringify({ model, records, startAttempts, endAttempts: attempts.length }, null, 2));
  console.log(JSON.stringify({ id:q.id, detKind:det.kind, liveKind:live.kind, detClaims:(det as any).claims?.length, liveClaims:(live as any).claims?.length, calls:attempts.length-callStart }));
  if(attempts.slice(callStart).some((a:any)=>a.status!==undefined && a.status>=400)) break;
  if(attempts.length - startAttempts >=3 && attempts.slice(-3).every((a:any)=>a.status!==200 && a.status!==undefined)) break;
}
console.log(JSON.stringify({ artifact: output.pathname, startAttempts, endAttempts: attempts.length, newAttempts: attempts.length-startAttempts, reservedUSD: attempts.length*reservationPerAttemptUSD, authorizedUSD }));
