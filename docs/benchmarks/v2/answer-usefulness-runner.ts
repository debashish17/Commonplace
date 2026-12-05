/** New usefulness evaluation: 14 NEW questions, held-out subset, live comparison */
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
try { ledger = JSON.parse(await readFile(ledgerPath,'utf8')); } catch { ledger = { model, authorizedUSD:20, reservationPerAttemptUSD:0.1, reservedUSD:0, attempts:[] }; }
let attempts = ledger.attempts ?? [];
const startAttempts = attempts.length;
const authorizedUSD = 20;
const reservationPerAttemptUSD = 0.1;
const maxNewAttempts = 40;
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
  if (attempts.length - startAttempts >= maxNewAttempts) throw new Error('40 new attempts limit');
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
  extractMeeting: adapter.extractMeeting.bind(adapter), answer: adapter.answer.bind(adapter),
  plan: async (input:any)=>{ try{ const r=await adapter.plan({...input, maxOutputTokens:2000}); trace.push({stage:'plan', result:r}); return r;} catch(e){ trace.push({stage:'plan', error:(e as Error).name}); throw e; } },
  answerV2: async (input:any)=>{ try{ const r=await adapter.answerV2({...input, maxOutputTokens:2000}); trace.push({stage:'assertions', result:r}); return r;} catch(e){ trace.push({stage:'assertions', error:(e as Error).name}); throw e; } },
};
const spec = JSON.parse(await readFile(new URL('./answer-usefulness.json', import.meta.url),'utf8'));
const questions = spec.questions;
const corpus = buildCorpus();
const repo = new EvalRepo(corpus);
const output = new URL('./answer-usefulness-results.json', import.meta.url);
const records:unknown[]=[];
resetContexts();
for(const q of questions){
  if(Date.now()-experimentStart >= maxElapsedMs) break;
  if(attempts.length - startAttempts >= maxNewAttempts) break;
  const claims = { workspaceId: q.workspaceId, userId: q.actorId, name: corpus.people.find(p=>p.id===q.actorId)!.name };
  // Clear context unless it's a follow-up (u-09)
  if(q.id !== 'u-09') clearContext(q.actorId, q.workspaceId);
  const store = await ingestCorpus(corpus, claims);
  const start = Date.now(); const traceStart = trace.length; const callStart = attempts.length;
  // Seed history for follow-up provenance: run u-08 deterministically first to populate context, then run u-09 with priorTurns
  if(q.id === 'u-09'){
    // Seed history deterministically in this isolated context before the live follow-up
    await askV2Question({ repo, store, claims, question: 'What changed for Initech Core since last month?', now: Date.parse('2026-12-01T12:00:00Z') });
  }
  const response = await askV2Question({ repo, store, claims, question: q.question, llm, now: Date.parse('2026-12-01T12:00:00Z'), priorTurns: q.priorTurns });
  records.push({ id: q.id, question: q.question, split: q.split, workspaceId: q.workspaceId, response, ms: Date.now()-start, providerCalls: attempts.length - callStart, trace: trace.slice(traceStart), expected: q.expected });
  await writeFile(output, JSON.stringify({ model, records }, null, 2));
  console.log(JSON.stringify({ id:q.id, kind:response.kind, calls:attempts.length-callStart, ms:Date.now()-start }));
  if(attempts.slice(callStart).some((a:any)=>a.status!==undefined && a.status>=400)) break;
  if(attempts.length - startAttempts >=3 && attempts.slice(-3).every((a:any)=>a.status!==200 && a.status!==undefined)) break;
}
console.log(JSON.stringify({ artifact: output.pathname, startAttempts, endAttempts: attempts.length, newAttempts: attempts.length-startAttempts, reservedUSD: attempts.length*reservationPerAttemptUSD, authorizedUSD }));
