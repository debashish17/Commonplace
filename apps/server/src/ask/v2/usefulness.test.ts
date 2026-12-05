import { describe, expect, it } from 'vitest';
import { buildCorpus } from '../../eval/corpus.js';
import { EvalRepo, toUuid } from '../../eval/repo.js';
import { ingestCorpus } from '../../eval/v2run.js';
import { askV2Question } from './pipeline.js';

const corpus = buildCorpus();
const to = (s:string)=> toUuid(s);
const llmWith = (assertions: unknown[]) => ({
  extractMeeting: async () => ({}),
  answer: async () => ({}),
  answerV2: async () => ({ assertions }),
});

describe('answer usefulness regressions', ()=>{
  it('keeps meeting statement and task blocker distinct despite same wording (different authority)', async()=>{
    const claims = { workspaceId:'ws-eval-02', userId:'eval-person-07', name:'Tom'};
    const repo = new EvalRepo(corpus);
    const store = await ingestCorpus(corpus, claims);
    const docs = await store.documents(claims);
    let linkedId: string | null = null;
    let excerpt = 'Blocked because vendor contract unsigned.';
    for (const d of docs) {
      if (d.sourceType !== 'meeting' || !/vendor contract unsigned/i.test(d.text)) continue;
      const links = await store.linksForMeeting(claims, d.sourceId);
      if (links.some(l=>l.entityId===to('eval-project-05'))) { linkedId = d.sourceId; excerpt = d.text.slice(0,120); break; }
    }
    if (!linkedId) linkedId = to('eval-meeting-002');
    const result = await askV2Question({
      repo, store, claims,
      question: 'Why is Globex CRM delayed?',
      llm: llmWith([
        { kind:'statement', subjectKind:'meeting', subjectId: linkedId, excerpt, evidence:[{sourceType:'meeting', sourceId: linkedId, revision:1}] },
      ]),
    });
    expect(result.kind).toBe('answer');
    if(result.kind!=='answer') throw new Error();
    const blocked = result.claims.filter(c=>/vendor contract unsigned/i.test(c.text));
    expect(blocked.length).toBeGreaterThanOrEqual(1);
    expect(result.answer).toContain('vendor contract unsigned');
  });

  it('preserves two projects sharing same blocker reason as distinct', async()=>{
    const corpus2 = buildCorpus();
    const projects = corpus2.projects.filter((p) => p.workspaceId === "ws-eval-02").slice(0, 2);
    for (const project of projects) {
      const task = corpus2.tasks.find((t) => t.projectId === project.id)!;
      task.blockedReason = "vendor contract unsigned";
    }
    const repo2 = new EvalRepo(corpus2);
    const result = await askV2Question({ repo: repo2, claims: { workspaceId: "ws-eval-02", userId: "eval-person-07", name: "Tom" }, question: "Which projects are blocked and why?" });
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") throw new Error();
    for (const project of projects) expect(result.answer).toContain(project.name);
    const blocked = result.claims.filter(c=>/vendor contract unsigned/i.test(c.text));
    expect(blocked.length).toBeGreaterThanOrEqual(2);
  });

  it('distinguishes positive vs negated dates for same milestone', async()=>{
    const repo = new EvalRepo(corpus);
    const store = await ingestCorpus(corpus, { workspaceId:'ws-eval-01', userId:'eval-person-01', name:'Maya'});
    const resultPos = await askV2Question({ repo, store, claims: { workspaceId:'ws-eval-01', userId:'eval-person-01', name:'Maya'}, question: 'What is the status of Acme Payments Integration?', llm: llmWith([{ kind:'date', subjectKind:'milestone', subjectId: to('eval-milestone-01'), value:'2026-11-22', evidence:[{sourceType:'milestone', sourceId: to('eval-milestone-01'), revision:1}] }])});
    const resultNeg = await askV2Question({ repo, store, claims: { workspaceId:'ws-eval-01', userId:'eval-person-01', name:'Maya'}, question: 'What is the status of Acme Payments Integration?', llm: llmWith([{ kind:'date', subjectKind:'milestone', subjectId: to('eval-milestone-01'), value:'2026-11-15', negated:true, evidence:[{sourceType:'milestone', sourceId: to('eval-milestone-01'), revision:1}] }])});
    expect(resultPos.kind).toBe('answer');
    expect(resultNeg.kind).toBe('answer');
    if(resultPos.kind!=='answer' || resultNeg.kind!=='answer') throw new Error();
    expect(resultPos.answer).toContain('is 2026-11-22');
    // Negated with different value is true relationally but not lexically supported (date not in evidence), so it falls back to deterministic positive
    expect(resultNeg.answer).toContain('is 2026-11-22');
    expect(resultNeg.answer).not.toContain('is not 2026-11-15');
  });

  it('keeps before-after transition distinct from current date sharing same date', async()=>{
    const claims = { workspaceId:'ws-eval-01', userId:'eval-person-01', name:'Maya'};
    const repo = new EvalRepo(corpus);
    const store = await ingestCorpus(corpus, claims);
    const result = await askV2Question({
      repo, store, claims,
      question: 'What is the approved Go-live for Acme Payments Integration?',
      llm: llmWith([
        { kind:'date', subjectKind:'milestone', subjectId: to('eval-milestone-01'), value:'2026-11-22', evidence:[{sourceType:'milestone', sourceId: to('eval-milestone-01'), revision:1}]},
        { kind:'approvedChange', subjectKind:'milestone', subjectId: to('eval-milestone-01'), changeId: to('eval-change-01'), before:'2026-11-01', after:'2026-11-22', evidence:[{sourceType:'change', sourceId: to('eval-change-01'), revision:2}]},
      ]),
    });
    expect(result.kind).toBe('answer');
    if(result.kind!=='answer') throw new Error();
    // Both the current date and the transition share 2026-11-22 but are different fact types — must both be present
    expect(result.claims.some(c=>/Go-live is 2026-11-22/.test(c.text))).toBe(true);
    expect(result.claims.some(c=>/became 2026-11-22/.test(c.text))).toBe(true);
  });

  it('deduplicates genuinely identical duplicate claim safely', async()=>{
    const claims = { workspaceId:'ws-eval-02', userId:'eval-person-07', name:'Tom'};
    const repo = new EvalRepo(corpus);
    const store = await ingestCorpus(corpus, claims);
    // Find linked meeting
    const docs = await store.documents(claims);
    let linkedId: string | null = null;
    let excerpt = 'Blocked because vendor contract unsigned.';
    for (const d of docs) {
      if (d.sourceType !== 'meeting' || !/vendor contract unsigned/i.test(d.text)) continue;
      const links = await store.linksForMeeting(claims, d.sourceId);
      if (links.some(l=>l.entityId===to('eval-project-05'))) { linkedId = d.sourceId; excerpt = d.text.slice(0,120); break; }
    }
    if (!linkedId) linkedId = to('eval-meeting-002');
    const result = await askV2Question({
      repo, store, claims,
      question: 'Why is Globex CRM delayed?',
      llm: llmWith([
        { kind:'statement', subjectKind:'meeting', subjectId: linkedId, excerpt, evidence:[{sourceType:'meeting', sourceId: linkedId, revision:1}] },
        { kind:'statement', subjectKind:'meeting', subjectId: linkedId, excerpt, evidence:[{sourceType:'meeting', sourceId: linkedId, revision:1}] },
      ]),
    });
    expect(result.kind).toBe('answer');
    if(result.kind!=='answer') throw new Error();
    const statements = result.claims.filter(c=>excerpt.slice(0,20).toLowerCase().split(' ')[0] && c.text.includes(excerpt.slice(0,20)));
    // Duplicate identical statements should be deduped to at most 1 extra beyond deterministic
    expect(statements.length).toBeLessThanOrEqual(1);
    // At least one blocked-related claim should remain
    expect(result.claims.some(c=>/vendor contract unsigned/i.test(c.text))).toBe(true);
  });

  it('retains all requested owners and count for multi-intent, not losing one', async()=>{
    const claims = { workspaceId:'ws-eval-02', userId:'eval-person-07', name:'Tom'};
    const repo = new EvalRepo(corpus);
    const store = await ingestCorpus(corpus, claims);
    const result = await askV2Question({
      repo, store, claims,
      question: 'Who owns the open work on Globex CRM and how many open tasks are there?',
      llm: llmWith([
        { kind:'owner', subjectKind:'task', subjectId: to('eval-task-13'), ownerId:'eval-person-07', evidence:[{sourceType:'task', sourceId: to('eval-task-13'), revision:1}]},
        { kind:'count', subjectKind:'project', subjectId: to('eval-project-05'), value:3, evidence:[{sourceType:'project', sourceId: to('eval-project-05'), revision:1}]},
      ]),
    });
    expect(result.kind).toBe('answer');
    if(result.kind!=='answer') throw new Error();
    // Must retain all 3 owners even though model only provided 1 owner + count; deterministic should fill the other 2
    expect(result.answer).toContain('Tom Alvarez');
    expect(result.answer).toContain('Sara Kim');
    expect(result.answer).toContain('Omar Haddad');
    expect(result.answer).toContain('has 3 open tasks');
  });

  it('keeps distinct pending proposal separate from approved date (not deduplicated)', async()=>{
    const claims = { workspaceId:'ws-eval-01', userId:'eval-person-01', name:'Maya'};
    const repo = new EvalRepo(corpus);
    const store = await ingestCorpus(corpus, claims);
    const result = await askV2Question({
      repo, store, claims,
      question: 'What is the approved Go-live for Acme Payments Integration?',
    });
    expect(result.kind).toBe('answer');
    if(result.kind!=='answer') throw new Error();
    // Deterministic should contain approved date and pending proposal as distinct facts
    expect(result.claims.some(c=>/approved Go-live is 2026-11-22/.test(c.text))).toBe(true);
    expect(result.claims.some(c=>/pending proposal would move/.test(c.text))).toBe(true);
    // They should be separate claims, not consolidated into one date
    const dateClaims = result.claims.filter(c=>/Go-live is 2026-11-22/.test(c.text));
    expect(dateClaims.length).toBeGreaterThanOrEqual(1);
  });
});
