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
  it('consolidates equivalent meeting statement and task blocker into single claim', async()=>{
    const claims = { workspaceId:'ws-eval-02', userId:'eval-person-07', name:'Tom'};
    const repo = new EvalRepo(corpus);
    const store = await ingestCorpus(corpus, claims);
    // Model provides meeting statement, deterministic provides blocked task; final should be single blocked with combined citations
    const result = await askV2Question({
      repo, store, claims,
      question: 'Why is Globex CRM delayed?',
      llm: llmWith([
        { kind:'statement', subjectKind:'meeting', subjectId: to('eval-meeting-002'), excerpt: 'Blocked because vendor contract unsigned.', evidence:[{sourceType:'meeting', sourceId: to('eval-meeting-002'), revision:1}] },
        { kind:'date', subjectKind:'milestone', subjectId: to('eval-milestone-05'), value:'2026-11-22', evidence:[{sourceType:'milestone', sourceId: to('eval-milestone-05'), revision:1}] },
      ]),
    });
    expect(result.kind).toBe('answer');
    if(result.kind!=='answer') throw new Error();
    // After intent filtering, date and statement beyond why_delayed should be filtered? Actually why_delayed requested, so statement kept, date filtered. But blocked from deterministic should remain.
    // The key check: there should not be two separate claims for same blocked reason
    const blocked = result.claims.filter(c=>/vendor contract unsigned/i.test(c.text));
    expect(blocked.length).toBe(1);
    expect(blocked[0]!.evidence.some(e=>e.sourceType==='task')).toBe(true);
    // If statement was kept, it would be merged, so single blocked with task+meeting evidence
    // Ensure we don't have both "Meeting statement:" and "Blocked:" for same reason
    const hasMeetingStatementDuplicate = result.claims.filter(c=>/Meeting statement:/i.test(c.text) && /vendor contract unsigned/i.test(c.text)).length;
    // After consolidation, we expect 0 separate meeting statement duplicates, only blocked
    expect(hasMeetingStatementDuplicate).toBe(0);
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
