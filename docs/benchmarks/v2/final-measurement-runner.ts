/**
 * PHASE_2_FINAL_MEASUREMENT — frozen held-out live measurement
 * Candidate 23649a8, corpus v0-corpus-4, scorer v0-corpus-4, model muse-spark-1.3-contributor
 * No product edits. Ledger-enforced, offline validation before spend.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { buildCorpus, buildManifest } from '../../../apps/server/src/eval/corpus.js';
import { buildQuestionSet } from '../../../apps/server/src/eval/corpus.js';
import { EvalRepo, toUuid } from '../../../apps/server/src/eval/repo.js';
import { ingestCorpus } from '../../../apps/server/src/eval/v2run.js';
import { askV2Question } from '../../../apps/server/src/ask/v2/pipeline.js';
import { resetContexts, clearContext } from '../../../apps/server/src/ask/v2/context.js';
import { scoreCase } from '../../../apps/server/src/eval/score.js';
import type { EvalQuestion } from '../../../apps/server/src/eval/types.js';
import { MetaLlm } from '../../../apps/server/src/llm/meta.js';

const ROOT_COMMIT_CANDIDATE = '23649a8e3d10dfa01798615ff8f7b8b438de3a58';
const FROZEN_SCORER = 'v0-corpus-4';
const MODEL = 'muse-spark-1.3-contributor';
const BASE_URL = 'https://api.meta.ai/v1';

function sha256(s: string): string { return createHash('sha256').update(s).digest('hex'); }

async function main() {
  const mode = process.argv.includes('--live') && !process.argv.includes('--offline-only') ? 'full' : 'offline';
  if (mode === 'full' && !process.env.LLM_API_KEY) {
    try { process.loadEnvFile(fileURLToPath(new URL('../../../.env.local', import.meta.url))); } catch { /* report missing key below without exposing configuration */ }
  }
  // Freeze block
  let headCommit = '';
  try { headCommit = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim(); } catch { headCommit = 'unknown'; }
  const corpus = buildCorpus();
  const manifest = buildManifest(corpus);
  const { questions, labels } = buildQuestionSet(corpus);
  const labelById = new Map(labels.map(l => [l.id, l]));
  const heldOut = questions.filter(q => q.split === 'held-out');
  const dev = questions.filter(q => q.split === 'dev');
  console.log(`Freeze: candidate=${ROOT_COMMIT_CANDIDATE} head=${headCommit} corpusHash=${manifest.corpusHash} questionsHash=${manifest.questionsHash} labelsHash=${manifest.labelsHash} scorer=${manifest.scorerVersion} model=${MODEL}`);
  console.log(`Counts: held-out=${heldOut.length} dev=${dev.length} total=${questions.length}`);
  if (manifest.corpusHash !== 'e2ea3fea2637548d3338649ae5a8d47fd895864d4bfa1bf2c10f726b58ab061b') throw new Error('corpusHash mismatch');
  if (manifest.scorerVersion !== FROZEN_SCORER) throw new Error('scorer mismatch');
  if (heldOut.length !== 40) throw new Error(`held-out count ${heldOut.length} !=40`);
  if (dev.length !== 80) throw new Error(`dev count ${dev.length} !=80`);

  // Ledger validation
  const ledgerPath = new URL('./meta-live-ledger.json', import.meta.url);
  let ledger: any;
  try { ledger = JSON.parse(await readFile(ledgerPath, 'utf8')); } catch (e) { console.error('Ledger missing/invalid — fail closed'); throw e; }
  if (!ledger || ledger.authorizedUSD !== 20 || ledger.reservationPerAttemptUSD !== 0.1 || !Array.isArray(ledger.attempts) || !Number.isFinite(ledger.reservedUSD)) {
    throw new Error('Invalid ledger; refusing paid calls');
  }
  const startAttempts = ledger.attempts.length;
  const startReserved = ledger.reservedUSD;
  console.log(`Ledger start: attempts=${startAttempts} reservedUSD=${startReserved} authorizedUSD=${ledger.authorizedUSD}`);

  // Offline deterministic baseline for held-out (no spend)
  resetContexts();
  const offlineRows: any[] = [];
  const offlineStart = Date.now();
  for (const q of heldOut) {
    const label = labelById.get(q.id)!;
    const actor = corpus.people.find(p => p.id === q.actorId)!;
    const claims = { workspaceId: q.workspaceId, userId: q.actorId, name: actor.name };
    const repo = new EvalRepo(corpus);
    const store = await ingestCorpus(corpus, claims);
    // isolated per-question: clear before deterministic
    clearContext(q.actorId, q.workspaceId);
    // priorTurn setup if needed — run prior question deterministically to seed context
    if (q.priorTurns?.length) {
      for (const pt of q.priorTurns) {
        await askV2Question({ repo, store, claims, question: pt, asOf: q.referenceClock.slice(0,10), timezone: q.timezone, now: Date.parse(q.referenceClock), priorTurns: [] });
      }
    }
    const t0 = Date.now();
    const result: any = await askV2Question({ repo, store, claims, question: q.question, asOf: q.referenceClock.slice(0,10), timezone: q.timezone, now: Date.parse(q.referenceClock), priorTurns: q.priorTurns });
    const totalMs = Date.now() - t0;
    const sourceCorpusIds = result.kind === 'clarification' || result.kind === 'abstained' ? [] : (result.claims ?? []).flatMap((c: any) => c.evidence.map((e: any) => repo.toCorpusId(e.sourceId) ?? e.sourceId));
    const authorised = new Set([
      ...corpus.accounts.filter(a => a.workspaceId === q.workspaceId).map(a => a.id),
      ...corpus.projects.filter(p => p.workspaceId === q.workspaceId).map(p => p.id),
      ...corpus.milestones.filter(m => m.workspaceId === q.workspaceId).map(m => m.id),
      ...corpus.tasks.filter(t => t.workspaceId === q.workspaceId).map(t => t.id),
      ...corpus.commitments.filter(c => c.workspaceId === q.workspaceId).map(c => c.id),
      ...corpus.meetings.filter(m => m.workspaceId === q.workspaceId).map(m => m.id),
      ...corpus.changes.filter(c => c.workspaceId === q.workspaceId).map(c => c.id),
    ]);
    const score = scoreCase({ abstained: result.kind === 'abstained', answer: result.kind === 'clarification' ? result.question : result.answer, sourceIds: sourceCorpusIds }, label, [], authorised);
    offlineRows.push({
      id: q.id, category: q.category, expectedKind: label.expectedAnswerKind,
      detKind: result.kind, detAnswer: result.kind === 'clarification' ? result.question : result.answer,
      detClaims: result.claims?.length ?? 0, detSourceIds: sourceCorpusIds,
      detEvidence: result.claims?.map((c:any)=>({text:c.text, evidence:c.evidence})) ?? [],
      score, totalMs,
      priorTurns: q.priorTurns ?? []
    });
  }
  const offlineElapsed = Date.now() - offlineStart;
  const offlineSummary = {
    count: offlineRows.length,
    answerKinds: offlineRows.reduce((a:any,r)=>{a[r.detKind]=(a[r.detKind]||0)+1;return a;}, {}),
    abstentionCorrect: offlineRows.filter(r=>r.score.abstentionCorrect).length,
    factualSupport: offlineRows.filter(r=>r.score.factualSupport).length,
    citationIntegrity: offlineRows.filter(r=>r.score.citationIntegrity).length
  };
  console.log(`Offline deterministic held-out done: ${offlineElapsed}ms`, offlineSummary);
  const offlineOut = new URL('./final-measurement-offline.json', import.meta.url);
  await writeFile(offlineOut, JSON.stringify({ frozen: { candidate: ROOT_COMMIT_CANDIDATE, headCommit, corpusHash: manifest.corpusHash, questionsHash: manifest.questionsHash, labelsHash: manifest.labelsHash, scorerVersion: manifest.scorerVersion, datasetVersion: manifest.datasetVersion }, heldOut: offlineRows, summary: offlineSummary, elapsedMs: offlineElapsed }, null, 2));
  console.log(`Wrote offline ${offlineOut.pathname}`);

  if (mode === 'offline') {
    console.log('Offline-only validation passed; not spending.');
    return;
  }

  // Full live measurement — check key, enforce ceilings
  const key = process.env.LLM_API_KEY;
  if (!key) {
    console.error('LLM_API_KEY missing — fail closed for live; offline remains valid');
    const ledgerNow = JSON.parse(await readFile(ledgerPath,'utf8'));
    const outPathMissing = new URL('./final-measurement-results.json', import.meta.url);
    await writeFile(outPathMissing, JSON.stringify({
      frozen: { candidate: ROOT_COMMIT_CANDIDATE, headCommit, corpusHash: manifest.corpusHash, questionsHash: manifest.questionsHash, labelsHash: manifest.labelsHash, scorerVersion: manifest.scorerVersion, datasetVersion: manifest.datasetVersion, model: MODEL, baseURL: BASE_URL },
      ledger: { startAttempts, endAttempts: ledgerNow.attempts.length, newAttempts: ledgerNow.attempts.length - startAttempts, reservedUSD: ledgerNow.attempts.length*0.1, authorizedUSD: 20 },
      heldOutCount: heldOut.length,
      status: 'LIVE_INCOMPLETE — LLM_API_KEY missing; no provider calls made in this assignment',
      disclosure: 'Existing held-out split (40 questions) has been consulted previously and is not newly unseen independent data; see docs/benchmarks/v2/corpus-manifest.json',
      offlineSummary,
      rows: [],
      summary: { attempted: 0, completedLive: 0, errors: 0, note: 'Live blocked — key missing; offline deterministic evidence retained' },
      elapsedMs: Date.now() - offlineStart
    }, null, 2));
    console.log(`Wrote incomplete live results ${outPathMissing.pathname} — live blocked`);
    return;
  }
  // Re-read ledger to ensure no concurrent change
  let ledger2: any = JSON.parse(await readFile(ledgerPath, 'utf8'));
  if (ledger2.attempts.length !== startAttempts) throw new Error('Ledger changed during offline; abort');
  const authorizedUSD = 20;
  const reservationPerAttemptUSD = 0.1;
  const maxNewAttempts = 80;
  const maxPerTaskUSD = 8;
  const maxAllowed = Math.min(maxNewAttempts, Math.floor(maxPerTaskUSD / reservationPerAttemptUSD));
  const maxElapsedMs = 15*60*1000;
  const experimentStart = Date.now();
  let attempts = ledger2.attempts as any[];
  const startIdx = attempts.length;
  const saveLedger = async () => {
    const toSave = { model: MODEL, authorizedUSD, reservationPerAttemptUSD, reservedUSD: attempts.length*reservationPerAttemptUSD, attempts };
    await writeFile(ledgerPath, JSON.stringify(toSave, null, 2));
  };
  await saveLedger();
  const nativeFetch = globalThis.fetch;
  const transport: typeof fetch = async (url, options) => {
    if (new URL(String(url)).origin !== 'https://api.meta.ai') throw new Error('Unexpected origin');
    const body = JSON.parse(String(options?.body));
    if (body.model !== MODEL) throw new Error(`Unexpected model ${body.model}`);
    if (body.tools?.length) throw new Error('Unexpected tools');
    body.max_tokens = 2000;
    const serialized = JSON.stringify(body);
    const bytes = Buffer.byteLength(serialized,'utf8');
    if (bytes > 100000) throw new Error('byte cap');
    if (attempts.length*reservationPerAttemptUSD >= authorizedUSD) throw new Error('dollar ceiling');
    if (attempts.length - startIdx >= maxAllowed) throw new Error('80 new attempts limit');
    if (Date.now() - experimentStart >= maxElapsedMs) throw new Error('15min limit');
    const attempt:any = { bytes };
    attempts.push(attempt);
    await saveLedger();
    const start = Date.now();
    try {
      const resp = await nativeFetch(url, { ...options, body: serialized, signal: options?.signal ? (AbortSignal as any).any ? (AbortSignal as any).any([options.signal, AbortSignal.timeout(45000)]) : AbortSignal.timeout(45000) : AbortSignal.timeout(45000) });
      attempt.status = resp.status;
      const data = await resp.clone().json().catch(()=>null) as any;
      if (data?.usage) attempt.usage = data.usage;
      if (!resp.ok) attempt.error = String(data?.error?.message ?? 'Provider error').replaceAll(key,'[REDACTED]').slice(0,1200);
      return resp;
    } catch(e){ attempt.error=(e as Error).name; throw e; } finally { attempt.ms=Date.now()-start; await saveLedger(); }
  };
  const adapter = new MetaLlm({ apiKey: key, baseURL: BASE_URL, model: MODEL, maxRetries: 0, fetch: transport as any });
  const liveRows: any[] = [];
  resetContexts();
  for (const q of heldOut) {
    if (Date.now() - experimentStart >= maxElapsedMs) { console.log('Time exhausted'); break; }
    if (attempts.length - startIdx >= maxAllowed) { console.log('Attempt ceiling reached'); break; }
    const label = labelById.get(q.id)!;
    const actor = corpus.people.find(p => p.id === q.actorId)!;
    const claims = { workspaceId: q.workspaceId, userId: q.actorId, name: actor.name };
    // Deterministic comparison record (isolated)
    clearContext(q.actorId, q.workspaceId);
    const detStore = await ingestCorpus(corpus, claims);
    if (q.priorTurns?.length) {
      for (const pt of q.priorTurns) await askV2Question({ repo: new EvalRepo(corpus), store: detStore, claims, question: pt, asOf: q.referenceClock.slice(0,10), timezone: q.timezone, now: Date.parse(q.referenceClock), priorTurns: [] });
      clearContext(q.actorId, q.workspaceId);
      // Re-ingest after clear? ingest is stateless, but we need store after clear
    }
    const detRepo = new EvalRepo(corpus);
    // Need fresh store after prior context dance: we already have detStore but it has ingested corpus; prior calls used same claims but context cleared separately
    // For simplicity, re-create store for actual question after prior seeding? Actually prior seeding already populated context via askV2Question's internal context; not store.
    // Reuse detStore for final det call (with priorTurns)
    const detT0 = Date.now();
    let detResult: any;
    try {
      // Rebuild prior context deterministically: need priorTurns context to be set. The prior calls above set context for priorTurns; the final call uses priorTurns array to trigger follow-up logic (approve_provenance)
      // So we need to ensure context has changeIds from prior answer. The prior loop did that, but we cleared between loop and final? Adjust: keep prior context.
      // Simpler: run prior deterministically without clearing, then final.
      // So redo with correct isolation:
      clearContext(q.actorId, q.workspaceId);
      const dStore2 = await ingestCorpus(corpus, claims);
      if (q.priorTurns?.length) {
        for (const pt of q.priorTurns) {
          await askV2Question({ repo: new EvalRepo(corpus), store: dStore2, claims, question: pt, asOf: q.referenceClock.slice(0,10), timezone: q.timezone, now: Date.parse(q.referenceClock), priorTurns: [] });
        }
      }
      detResult = await askV2Question({ repo: new EvalRepo(corpus), store: dStore2, claims, question: q.question, asOf: q.referenceClock.slice(0,10), timezone: q.timezone, now: Date.parse(q.referenceClock), priorTurns: q.priorTurns });
    } catch(e) { detResult = { kind: 'error', answer: String(e), claims: [] }; }
    const detMs = Date.now() - detT0;
    const detSourceIds = detResult.kind === 'clarification' || detResult.kind === 'abstained' || detResult.kind === 'error' ? [] : (detResult.claims ?? []).flatMap((c:any)=>c.evidence.map((e:any)=> new EvalRepo(corpus).toCorpusId(e.sourceId) ?? e.sourceId));

    // Live mode isolated — providerCallsBefore includes prior-turn usage
    clearContext(q.actorId, q.workspaceId);
    const liveStore = await ingestCorpus(corpus, claims);
    const providerCallsBefore = attempts.length;
    const liveT0 = Date.now();
    let livePriorDone = false;
    if (q.priorTurns?.length) {
      for (const pt of q.priorTurns) {
        try { await askV2Question({ repo: new EvalRepo(corpus), store: liveStore, claims, question: pt, asOf: q.referenceClock.slice(0,10), timezone: q.timezone, now: Date.parse(q.referenceClock), priorTurns: [], llm: adapter as any }); } catch {}
      }
      livePriorDone = true;
    }
    let liveResult: any;
    let liveError: string | null = null;
    try {
      liveResult = await askV2Question({ repo: new EvalRepo(corpus), store: liveStore, claims, question: q.question, asOf: q.referenceClock.slice(0,10), timezone: q.timezone, now: Date.parse(q.referenceClock), priorTurns: q.priorTurns, llm: adapter as any });
    } catch(e) {
      liveError = (e as Error).message?.slice(0,500) ?? String(e);
      liveResult = { kind: 'error', answer: `provider error: ${liveError}`, claims: [], error: liveError };
    }
    const liveTotalMs = Date.now() - liveT0;
    const providerCalls = attempts.length - providerCallsBefore;
    const providerMs = attempts.slice(providerCallsBefore).reduce((s,a)=>s+(a.ms||0),0);
    const usage = attempts.slice(providerCallsBefore).filter(a=>a.usage).map(a=>a.usage);
    const totalTokens = usage.reduce((s,u)=>s+(u.total_tokens||0),0);
    const providerFailed = attempts.slice(providerCallsBefore).some((a:any)=>a.status!==undefined && a.status!==200 || a.error);
    const measurementStatus = liveError ? 'provider_failed' : providerFailed ? 'provider_failed_fallback' : providerCalls===0 ? 'deterministic_only' : 'live_pipeline_exercised';
    const liveSourceIds = liveResult.kind === 'clarification' || liveResult.kind === 'abstained' || liveResult.kind === 'error' ? [] : (liveResult.claims ?? []).flatMap((c:any)=>c.evidence.map((e:any)=> new EvalRepo(corpus).toCorpusId(e.sourceId) ?? e.sourceId));
    const authorisedSet = new Set([
      ...corpus.accounts.filter(a => a.workspaceId === q.workspaceId).map(a => a.id),
      ...corpus.projects.filter(p => p.workspaceId === q.workspaceId).map(p => p.id),
      ...corpus.milestones.filter(m => m.workspaceId === q.workspaceId).map(m => m.id),
      ...corpus.tasks.filter(t => t.workspaceId === q.workspaceId).map(t => t.id),
      ...corpus.commitments.filter(c => c.workspaceId === q.workspaceId).map(c => c.id),
      ...corpus.meetings.filter(m => m.workspaceId === q.workspaceId).map(m => m.id),
      ...corpus.changes.filter(c => c.workspaceId === q.workspaceId).map(c => c.id),
    ]);
    const detScore = scoreCase({ abstained: detResult.kind === 'abstained', answer: detResult.kind==='clarification'?detResult.question: (detResult.answer ?? ''), sourceIds: detSourceIds }, label, [], authorisedSet);
    const liveScore = liveResult.kind === 'error' ? { error: liveError, citationIntegrity: false, factualSupport: false, abstentionCorrect: false, forbiddenHit: false } : scoreCase({ abstained: liveResult.kind==='abstained', answer: liveResult.kind==='clarification'?liveResult.question:liveResult.answer, sourceIds: liveSourceIds }, label, [], authorisedSet);
    liveRows.push({
      id: q.id, category: q.category, expectedKind: label.expectedAnswerKind, expectedFacts: label.expectedFacts, factEvidence: label.factEvidence,
      question: q.question, priorTurns: q.priorTurns ?? [],
      det: { kind: detResult.kind, answer: detResult.kind==='clarification'?detResult.question:detResult.answer, claims: detResult.claims?.length ?? 0, sourceIds: detSourceIds, evidence: detResult.claims?.map((c:any)=>({text:c.text, evidence:c.evidence})) ?? [], score: detScore, totalMs: detMs },
      live: { measurementStatus, kind: liveResult.kind, answer: liveResult.kind==='clarification'?liveResult.question:liveResult.answer, claims: liveResult.claims?.length ?? 0, sourceIds: liveSourceIds, evidence: liveResult.claims?.map((c:any)=>({text:c.text, evidence:c.evidence})) ?? [], score: liveScore, totalMs: liveTotalMs, providerMs, providerCalls, usage, totalTokens, error: liveError },
    });
    console.log(JSON.stringify({ id:q.id, det:detResult.kind, live:liveResult.kind, measurementStatus, detScore:detScore.factualSupport, liveScore:(liveScore as any).factualSupport, calls:providerCalls }));
    const outPath = new URL('./final-measurement-results.json', import.meta.url);
    await writeFile(outPath, JSON.stringify({ frozen: { candidate: ROOT_COMMIT_CANDIDATE, headCommit, corpusHash: manifest.corpusHash, questionsHash: manifest.questionsHash, labelsHash: manifest.labelsHash, scorerVersion: manifest.scorerVersion, datasetVersion: manifest.datasetVersion, model: MODEL, baseURL: BASE_URL }, ledger: { startAttempts, endAttempts: attempts.length, newAttempts: attempts.length-startAttempts, reservedUSD: attempts.length*0.1, authorizedUSD }, heldOutCount: heldOut.length, rows: liveRows, summary: null }, null, 2));
    if (providerFailed) { console.log('Provider failure: stopping without treating fallback as live success'); break; }
    if (attempts.length - startIdx >=3 && attempts.slice(-3).every((a:any)=>a.status!==200 && a.status!==undefined && !a.status)) break;
  }
  const endAttempts = attempts.length;
  await saveLedger();
  // finalize summary — only live_pipeline_exercised counts as live success
  const summary = {
    attempted: liveRows.length,
    completedLive: liveRows.filter(r=>r.live.measurementStatus==='live_pipeline_exercised' && r.live.kind!=='error').length,
    deterministicOnly: liveRows.filter(r=>r.live.measurementStatus==='deterministic_only').length,
    providerFailed: liveRows.filter(r=>r.live.measurementStatus?.startsWith('provider_failed')).length,
    errors: liveRows.filter(r=>r.live.kind==='error').length,
    liveFactualSupport: liveRows.filter(r=>r.live.measurementStatus==='live_pipeline_exercised' && (r.live.score as any).factualSupport).length,
    liveCitationIntegrity: liveRows.filter(r=>r.live.measurementStatus==='live_pipeline_exercised' && r.live.score.citationIntegrity).length,
    liveAbstentionCorrect: liveRows.filter(r=>r.live.measurementStatus==='live_pipeline_exercised' && r.live.score.abstentionCorrect).length,
    byCategory: {} as any
  };
  for (const cat of [...new Set(liveRows.map(r=>r.category))]) {
    const grp = liveRows.filter(r=>r.category===cat);
    summary.byCategory[cat] = { total: grp.length, liveFactual: grp.filter(r=>r.live.measurementStatus==='live_pipeline_exercised' && (r.live.score as any).factualSupport).length, detFactual: grp.filter(r=>r.det.score.factualSupport).length };
  }
  const finalOut = new URL('./final-measurement-results.json', import.meta.url);
  let existing: any = JSON.parse(await readFile(finalOut,'utf8'));
  existing.summary = summary;
  existing.elapsedMs = Date.now() - experimentStart;
  existing.liveRows = undefined;
  await writeFile(finalOut, JSON.stringify(existing, null, 2));
  console.log(`Live done: attempts ${startAttempts}->${endAttempts} reserved ${endAttempts*0.1} summary`, summary);
}

main().catch(e=>{ console.error(e); process.exit(1); });
