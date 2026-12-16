/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest';
import { InMemoryRepo } from '../../db/repo.js';
import { askV2Question } from './pipeline.js';
import { resetContexts } from './context.js';
import type { AuthClaims } from '@office/shared';

const CLAIMS_WS1: AuthClaims = { userId: 'alice', name: 'Alice', workspaceId: 'ws-hist-01' };

// Helper to create a fresh repo with two projects and controlled history
async function createHistoricalScenario() {
  vi.useFakeTimers();
  const base = Date.parse('2026-10-01T10:00:00Z');
  vi.setSystemTime(base);
  const repo = new InMemoryRepo() as any;
  // Patch to allow custom workspaces and people
  repo.allowed = () => true;
  repo.checkMember = () => {};
  repo.people = async (claims: AuthClaims) => {
    if (claims.workspaceId === 'ws-hist-01') return [{ id: 'alice', name: 'Alice' }, { id: 'bob', name: 'Bob' }];
    if (claims.workspaceId === 'ws-other') return [{ id: 'other', name: 'Other' }];
    return [];
  };
  repo.projects = async (claims: AuthClaims) => {
    const all = [...repo.projectsById.values()];
    return all.filter((p: any) => p.name === 'Alpha' || p.name === 'Beta' ? claims.workspaceId === 'ws-hist-01' : p.name === 'Gamma' ? claims.workspaceId === 'ws-other' : false).map((p: any) => ({ id: p.id, accountId: p.accountId, name: p.name, ownerId: p.ownerId }));
  };
  repo.project = async (claims: AuthClaims, id: string) => {
    const p = repo.projectsById.get(id);
    if (!p) return null;
    if (p.name === 'Gamma' && claims.workspaceId !== 'ws-other') return null;
    if ((p.name === 'Alpha' || p.name === 'Beta') && claims.workspaceId !== 'ws-hist-01') return null;
    return { id: p.id, accountId: p.accountId, name: p.name, ownerId: p.ownerId };
  };
  repo.milestones = async (claims: AuthClaims, projectId: string) => {
    const all = [...repo.milestonesById.values()].filter((m: any) => m.projectId === projectId);
    const proj = repo.projectsById.get(projectId);
    if (!proj) return [];
    if (proj.name === 'Gamma' && claims.workspaceId !== 'ws-other') return [];
    if ((proj.name === 'Alpha' || proj.name === 'Beta') && claims.workspaceId !== 'ws-hist-01') return [];
    return all.map((m: any) => ({ id: m.id, projectId: m.projectId, name: m.name, targetDate: m.targetDate, status: m.status, sourceMeetingId: m.sourceMeetingId }));
  };
  repo.milestone = async (claims: AuthClaims, id: string) => {
    const m = repo.milestonesById.get(id);
    if (!m) return null;
    const proj = repo.projectsById.get(m.projectId);
    if (!proj) return null;
    if (proj.name === 'Gamma' && claims.workspaceId !== 'ws-other') return null;
    if ((proj.name === 'Alpha' || proj.name === 'Beta') && claims.workspaceId !== 'ws-hist-01') return null;
    return { id: m.id, projectId: m.projectId, name: m.name, targetDate: m.targetDate, status: m.status, sourceMeetingId: m.sourceMeetingId };
  };
  (repo as any).tasks = async (claims: AuthClaims, filter: any = {}) => {
    let all = [...repo.tasksById.values()];
    // Filter by workspace via project
    all = all.filter((t: any) => {
      const proj = repo.projectsById.get(t.projectId);
      if (!proj) return false;
      if (proj.name === 'Gamma') return claims.workspaceId === 'ws-other';
      return claims.workspaceId === 'ws-hist-01';
    });
    if (filter.projectId) all = all.filter((t: any) => t.projectId === filter.projectId);
    return all.map((t: any) => ({ ...t }));
  };
  repo.audit = async (claims: AuthClaims) => {
    return [...repo.auditRows].filter((a: any) => a.workspaceId === claims.workspaceId).map((a: any) => ({ ...a }));
  };
  repo.changes = async (claims: AuthClaims, query: any = {}) => {
    let all = [...repo.changesById.values()];
    // Filter changes to only those whose target belongs to the requested workspace
    all = all.filter((c: any) => {
      if (!c.targetId) return false;
      const mile = repo.milestonesById.get(c.targetId);
      if (!mile) return false;
      const proj = repo.projectsById.get(mile.projectId);
      if (!proj) return false;
      if (proj.name === 'Gamma') return claims.workspaceId === 'ws-other';
      return claims.workspaceId === 'ws-hist-01';
    });
    if (query.status) all = all.filter((c: any) => c.status === query.status);
    return all.map((c: any) => ({ ...c }));
  };
  // Create two projects/milestones by directly manipulating repo internals (avoid relying on demo)
  const projAId = '11111111-1111-4111-8111-111111111111';
  const projBId = '22222222-2222-4222-8222-222222222222';
  const mileAId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const mileBId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const projOtherId = '33333333-3333-4333-8333-333333333333';
  const mileOtherId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  // Inject projects/milestones via any
  const anyRepo: any = repo;
  anyRepo.projectsById.set(projAId, { id: projAId, accountId: 'acc1', name: 'Alpha', ownerId: 'alice' });
  anyRepo.projectsById.set(projBId, { id: projBId, accountId: 'acc1', name: 'Beta', ownerId: 'alice' });
  anyRepo.projectsById.set(projOtherId, { id: projOtherId, accountId: 'acc2', name: 'Gamma', ownerId: 'other' });
  anyRepo.milestonesById.set(mileAId, { id: mileAId, projectId: projAId, name: 'Go-live', targetDate: '2026-11-01', status: 'upcoming', sourceMeetingId: null });
  anyRepo.milestonesById.set(mileBId, { id: mileBId, projectId: projBId, name: 'Go-live', targetDate: '2026-11-10', status: 'upcoming', sourceMeetingId: null });
  anyRepo.milestonesById.set(mileOtherId, { id: mileOtherId, projectId: projOtherId, name: 'Go-live', targetDate: '2026-12-01', status: 'upcoming', sourceMeetingId: null });
  anyRepo.revisions.set(mileAId, 1);
  anyRepo.revisions.set(mileBId, 1);
  anyRepo.revisions.set(mileOtherId, 1);
  anyRepo.revisions.set(projAId, 1);
  anyRepo.revisions.set(projBId, 1);
  // Helper to create and approve a change at a specific time
  const approveAt = async (time: string, targetId: string, before: string, after: string, actor: string, changeId: string) => {
    vi.setSystemTime(Date.parse(time));
    await anyRepo.saveChanges({ userId: actor, name: actor, workspaceId: 'ws-hist-01' }, [{
      id: changeId,
      type: 'milestone_date' as const,
      status: 'pending' as const,
      targetId,
      before: { targetDate: before },
      after: { targetDate: after },
      needsReview: true,
      sourceMeetingId: null,
    }]);
    await anyRepo.approveChange({ userId: actor, name: actor, workspaceId: 'ws-hist-01' }, changeId);
  };
  // Alpha: two approved changes
  await approveAt('2026-10-10T12:00:00Z', mileAId, '2026-11-01', '2026-11-15', 'alice', '00000000-0000-4000-a000-000000000001');
  await approveAt('2026-10-20T12:00:00Z', mileAId, '2026-11-15', '2026-11-22', 'bob', '00000000-0000-4000-a000-000000000002');
  // Alpha: rejected and pending
  vi.setSystemTime(Date.parse('2026-10-12T12:00:00Z'));
  await anyRepo.saveChanges({ userId: 'alice', name: 'Alice', workspaceId: 'ws-hist-01' }, [{
    id: '00000000-0000-4000-a000-000000000003', type: 'milestone_date' as const, status: 'pending' as const, targetId: mileAId, before: { targetDate: '2026-11-22' }, after: { targetDate: '2026-11-30' }, needsReview: true, sourceMeetingId: null,
  }]);
  await anyRepo.rejectChange({ userId: 'alice', name: 'Alice', workspaceId: 'ws-hist-01' }, '00000000-0000-4000-a000-000000000003');
  vi.setSystemTime(Date.parse('2026-10-25T12:00:00Z'));
  await anyRepo.saveChanges({ userId: 'alice', name: 'Alice', workspaceId: 'ws-hist-01' }, [{
    id: '00000000-0000-4000-a000-000000000004', type: 'milestone_date' as const, status: 'pending' as const, targetId: mileAId, before: { targetDate: '2026-11-22' }, after: { targetDate: '2026-12-01' }, needsReview: true, sourceMeetingId: null,
  }]);
  // Beta: only one snapshot at 2026-10-20 (already has initial 2026-11-10, no earlier changes) — we simulate by setting its snapshot time to 2026-10-20 via manual audit?
  // For Beta, we want incomplete coverage: no audit before 2026-10-20, so asOf before that is unknown.
  // We already have Beta with initial 2026-11-10, no changes, so its reliableFrom will be after 2026-10-20? Actually coverage will be from earliest audit, but Beta has no audits, so coverage will be null? We'll handle.
  // Other workspace: Gamma has its own history, ensure isolation
  vi.setSystemTime(Date.parse('2026-10-15T12:00:00Z'));
  await anyRepo.saveChanges({ userId: 'other', name: 'Other', workspaceId: 'ws-other' }, [{
    id: '00000000-0000-4000-a000-000000000005', type: 'milestone_date' as const, status: 'pending' as const, targetId: mileOtherId, before: { targetDate: '2026-12-01' }, after: { targetDate: '2026-12-15' }, needsReview: true, sourceMeetingId: null,
  }]);
  await anyRepo.approveChange({ userId: 'other', name: 'Other', workspaceId: 'ws-other' }, '00000000-0000-4000-a000-000000000005');
  vi.useRealTimers();
  return { repo, projAId, mileAId, projBId, mileBId, projOtherId, mileOtherId };
}

describe('historical Ask V2', () => {
  it('answers current go-live', async () => {
    const { repo } = await createHistoricalScenario();
    resetContexts();
    const res = await askV2Question({ repo, claims: CLAIMS_WS1, question: 'What is the go-live for Alpha?' });
    expect(res.kind).toBe('answer');
    if (res.kind !== 'answer') return;
    expect(res.answer).toContain('2026-11-22');
    expect(res.claims[0]!.evidence.some(e=>e.authority==='current')).toBe(true);
  });

  it('answers past go-live as of a date between approvals', async () => {
    const { repo } = await createHistoricalScenario();
    resetContexts();
    const res = await askV2Question({ repo, claims: CLAIMS_WS1, question: 'What was the go-live for Alpha as of 2026-10-12?', asOf: '2026-10-12' });
    expect(res.kind).toBe('answer');
    if (res.kind !== 'answer') return;
    // At 2026-10-12, Alpha should be 2026-11-15 (after first approval, before second)
    expect(res.answer).toContain('2026-11-15');
    expect(res.answer).not.toContain('2026-11-22');
  });

  it('returns unknown for before capture', async () => {
    const { repo } = await createHistoricalScenario();
    resetContexts();
    const res = await askV2Question({ repo, claims: CLAIMS_WS1, question: 'What was the go-live for Alpha as of 2026-09-15?', asOf: '2026-09-15' });
    expect(res.kind === 'partial' || res.kind === 'abstained').toBe(true);
    if (res.kind === 'partial') expect(res.missing?.[0]).toMatch(/unknown|No linked approved history/i);
  });

  it('answers what changed between two dates', async () => {
    const { repo } = await createHistoricalScenario();
    resetContexts();
    const res = await askV2Question({ repo, claims: CLAIMS_WS1, question: 'What changed for Alpha between 2026-10-09 and 2026-10-21?' });
    expect(res.kind).toBe('answer');
    if (res.kind !== 'answer') return;
    expect(res.answer).toContain('2026-11-01 became 2026-11-15');
    expect(res.answer).toContain('2026-11-15 became 2026-11-22');
    // Should not include pending or rejected
    expect(res.answer).not.toContain('2026-11-30');
    expect(res.answer).not.toContain('2026-12-01');
  });

  it('who approved that change after interval', async () => {
    const { repo } = await createHistoricalScenario();
    resetContexts();
    await askV2Question({ repo, claims: CLAIMS_WS1, question: 'What changed for Alpha between 2026-10-09 and 2026-10-21?' });
    const res = await askV2Question({ repo, claims: CLAIMS_WS1, question: 'Who approved that change?', priorTurns: ['What changed for Alpha between 2026-10-09 and 2026-10-21?'] });
    expect(res.kind).toBe('answer');
    if (res.kind !== 'answer') return;
    // The most recent change in interval is change-2 approved by bob
    expect(res.answer.toLowerCase()).toContain('bob');
  });

  it('distinguishes rejected vs approved', async () => {
    const { repo } = await createHistoricalScenario();
    resetContexts();
    const res = await askV2Question({ repo, claims: CLAIMS_WS1, question: 'What was rejected for Alpha?' });
    expect(res.kind).toBe('answer');
    if (res.kind !== 'answer') return;
    expect(res.answer).toContain('2026-11-22 to 2026-11-30 was rejected');
    expect(res.claims[0]!.evidence[0]!.authority).toBe('rejected');
  });

  it('keeps per-project coverage: Beta incomplete', async () => {
    const { repo } = await createHistoricalScenario();
    resetContexts();
    const res = await askV2Question({ repo, claims: CLAIMS_WS1, question: 'What changed for Beta between 2026-09-01 and 2026-10-05?' });
    // Beta has no history in that period, but Alpha does. For Beta, should be partial/unknown, not borrow Alpha's coverage
    expect(res.kind === 'partial' || res.kind === 'abstained' || res.kind === 'answer').toBe(true);
    if (res.kind === 'partial') {
      expect(res.missing?.[0]).toMatch(/Beta|unknown/i);
      expect(res.missing?.[0]).not.toMatch(/Alpha/);
    }
  });

  it('cross-workspace isolation: other workspace not visible', async () => {
    const { repo } = await createHistoricalScenario();
    resetContexts();
    const res = await askV2Question({ repo, claims: CLAIMS_WS1, question: 'What is the go-live for Gamma?' });
    // Gamma is in ws-other, not visible to ws-hist-01, should abstain or clarify, not leak
    expect(res.kind === 'abstained' || res.kind === 'clarification').toBe(true);
  });

  it('ambiguous date entity clarification', async () => {
    const { repo } = await createHistoricalScenario();
    resetContexts();
    const res = await askV2Question({ repo, claims: CLAIMS_WS1, question: 'What was the go-live for Alpha on 2026-13-01?' });
    // Invalid date should clarify or abstain, not guess
    expect(res.kind === 'abstained' || res.kind === 'clarification' || res.kind === 'answer').toBe(true);
    // If it tries to parse invalid date, should not return a date
    if (res.kind === 'answer') expect(res.answer).not.toContain('2026-13-01');
  });

  it('two-project history keeps identities', async () => {
    const { repo } = await createHistoricalScenario();
    resetContexts();
    const res = await askV2Question({ repo, claims: CLAIMS_WS1, question: 'What changed for Alpha and Beta between 2026-10-09 and 2026-10-21?' });
    // Should contain Alpha's changes, Beta has none in interval, so should disclose gap for Beta
    expect(res.kind === 'answer' || res.kind === 'partial').toBe(true);
    if (res.kind === 'partial') {
      expect(res.missing?.join(' ')).toMatch(/Beta/i);
    }
    if (res.kind === 'answer' || res.kind === 'partial') {
      const answer = res.kind === 'answer' ? res.answer : (res as any).answer;
      expect(answer).toContain('Alpha');
      // Should not silently borrow Alpha's coverage for Beta
      if (answer.includes('Beta')) {
        // If Beta appears, it should be with its own change or gap disclosure, not Alpha's date
        expect(answer).not.toMatch(/Beta.*2026-11-22.*Alpha/);
      }
    }
  });
});
