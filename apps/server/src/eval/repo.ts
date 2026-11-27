/** Read-only test `Repo` serving the frozen V2-0B synthetic corpus. */
import { createHash } from "node:crypto";
import type {
  Account,
  AuthClaims,
  ChatMessage,
  Commitment,
  Contact,
  Meeting,
  Milestone,
  PersonRef,
  Project,
  ProposedChange,
  ProposedChangeQuery,
  Task,
} from "@office/shared";
import type { Membership, Repo, AuditRow, MeetingInput, TaskFilter } from "../db/repo.js";
import type { EvalCorpus } from "./types.js";

/** Deterministic UUID from a stable eval ID (shared schemas require UUIDs). */
export function toUuid(evalId: string): string {
  const hex = createHash("sha256").update(evalId).digest("hex").slice(0, 32);
  const chr = hex.split("");
  chr[12] = "4";
  const variant = Number.parseInt(chr[16] ?? "0", 16);
  chr[16] = ((variant & 0x3) | 0x8).toString(16);
  const joined = chr.join("");
  return `${joined.slice(0, 8)}-${joined.slice(8, 12)}-${joined.slice(12, 16)}-${joined.slice(16, 20)}-${joined.slice(20, 32)}`;
}

export class EvalRepo implements Repo {
  private readonly byUuid = new Map<string, string>();

  constructor(private readonly corpus: EvalCorpus) {
    for (const a of corpus.accounts) this.byUuid.set(toUuid(a.id), a.id);
    for (const p of corpus.projects) this.byUuid.set(toUuid(p.id), p.id);
    for (const m of corpus.milestones) this.byUuid.set(toUuid(m.id), m.id);
    for (const t of corpus.tasks) this.byUuid.set(toUuid(t.id), t.id);
    for (const c of corpus.commitments) this.byUuid.set(toUuid(c.id), c.id);
    for (const m of corpus.meetings) this.byUuid.set(toUuid(m.id), m.id);
  }

  /** Maps a shared UUID back to its corpus ID, or null when fabricated. */
  toCorpusId(uuid: string): string | null {
    return this.byUuid.get(uuid) ?? null;
  }

  private inWorkspace(claims: AuthClaims): boolean {
    return this.corpus.workspaces.some((w) => w.id === claims.workspaceId);
  }

  private wsAccounts(claims: AuthClaims): EvalCorpus["accounts"] {
    return this.corpus.accounts.filter((a) => a.workspaceId === claims.workspaceId);
  }

  private wsProjects(claims: AuthClaims): EvalCorpus["projects"] {
    return this.corpus.projects.filter((p) => p.workspaceId === claims.workspaceId);
  }

  async member(claims: AuthClaims): Promise<Membership | null> {
    if (!this.inWorkspace(claims)) return null;
    return { userId: claims.userId, workspaceId: claims.workspaceId, role: "member" };
  }

  async people(claims: AuthClaims): Promise<PersonRef[]> {
    return this.corpus.people
      .filter((p) => p.workspaceId === claims.workspaceId)
      .map((p) => ({ id: p.id, name: p.name }));
  }

  async account(claims: AuthClaims, id: string): Promise<Account | null> {
    if (!this.inWorkspace(claims)) return null;
    const found = this.wsAccounts(claims).find((a) => toUuid(a.id) === id);
    if (!found) return null;
    const owner = this.corpus.people.find((p) => p.workspaceId === found.workspaceId);
    return { id: found.id === id ? toUuid(found.id) : id, name: found.name, dealStage: "qualified", ownerId: owner?.id ?? "eval-person-01" };
  }

  async accounts(claims: AuthClaims): Promise<Account[]> {
    return this.wsAccounts(claims).map((a) => {
      const owner = this.corpus.people.find((p) => p.workspaceId === a.workspaceId);
      return { id: toUuid(a.id), name: a.name, dealStage: "qualified", ownerId: owner?.id ?? "eval-person-01" };
    });
  }

  async contacts(claims: AuthClaims, accountId: string): Promise<Contact[]> {
    void claims;
    void accountId;
    return [];
  }

  async project(claims: AuthClaims, id: string): Promise<Project | null> {
    const found = this.wsProjects(claims).find((p) => toUuid(p.id) === id);
    if (!found) return null;
    return { id: toUuid(found.id), accountId: toUuid(found.accountId), name: found.name, ownerId: this.ownerFor(found.id) };
  }

  async projects(claims: AuthClaims): Promise<Project[]> {
    return this.wsProjects(claims).map((p) => ({
      id: toUuid(p.id),
      accountId: toUuid(p.accountId),
      name: p.name,
      ownerId: this.ownerFor(p.id),
    }));
  }

  private ownerFor(projectId: string): string {
    return this.corpus.tasks.find((t) => t.projectId === projectId)?.ownerId ?? "eval-person-01";
  }

  async milestone(claims: AuthClaims, id: string): Promise<Milestone | null> {
    const found = this.corpus.milestones.find(
      (m) => m.workspaceId === claims.workspaceId && toUuid(m.id) === id,
    );
    if (!found) return null;
    return { id: toUuid(found.id), projectId: toUuid(found.projectId), name: found.name, targetDate: found.targetDate, status: "upcoming", sourceMeetingId: null };
  }

  async milestones(claims: AuthClaims, projectId: string): Promise<Milestone[]> {
    const corpusProject = this.corpus.projects.find((p) => toUuid(p.id) === projectId);
    if (!corpusProject || corpusProject.workspaceId !== claims.workspaceId) return [];
    return this.corpus.milestones
      .filter((m) => m.projectId === corpusProject.id)
      .map((m) => ({ id: toUuid(m.id), projectId: toUuid(m.projectId), name: m.name, targetDate: m.targetDate, status: "upcoming" as const, sourceMeetingId: null }));
  }

  async task(claims: AuthClaims, id: string): Promise<Task | null> {
    const found = this.corpus.tasks.find(
      (t) => t.workspaceId === claims.workspaceId && toUuid(t.id) === id,
    );
    if (!found) return null;
    return this.mapTask(found);
  }

  async tasks(claims: AuthClaims, filter: TaskFilter = {}): Promise<Task[]> {
    return this.corpus.tasks
      .filter((t) => {
        if (t.workspaceId !== claims.workspaceId) return false;
        if (filter.projectId !== undefined && toUuid(t.projectId) !== filter.projectId) return false;
        if (filter.accountId !== undefined && toUuid(t.accountId) !== filter.accountId) return false;
        if (filter.ownerId !== undefined && t.ownerId !== filter.ownerId) return false;
        return true;
      })
      .map((t) => this.mapTask(t));
  }

  private mapTask(t: EvalCorpus["tasks"][number]): Task {
    const status = t.status === "doing" ? ("in_progress" as const) : t.status;
    return { id: toUuid(t.id), projectId: toUuid(t.projectId), accountId: null, title: t.title, ownerId: t.ownerId, dueDate: "2026-11-22", status, blockedReason: t.blockedReason, sourceMeetingId: null };
  }

  async commitment(claims: AuthClaims, id: string): Promise<Commitment | null> {
    const found = this.corpus.commitments.find(
      (c) => c.workspaceId === claims.workspaceId && toUuid(c.id) === id,
    );
    if (!found) return null;
    return { id: toUuid(found.id), accountId: toUuid(found.accountId), text: found.text, dueDate: found.dueDate, linkedTaskId: null, linkedMilestoneId: null, sourceMeetingId: null };
  }

  async commitments(claims: AuthClaims, accountId: string): Promise<Commitment[]> {
    const corpusAccount = this.corpus.accounts.find((a) => toUuid(a.id) === accountId);
    if (!corpusAccount || corpusAccount.workspaceId !== claims.workspaceId) return [];
    return this.corpus.commitments
      .filter((c) => c.accountId === corpusAccount.id)
      .map((c) => ({ id: toUuid(c.id), accountId: toUuid(c.accountId), text: c.text, dueDate: c.dueDate, linkedTaskId: null, linkedMilestoneId: null, sourceMeetingId: null }));
  }

  async createMeeting(claims: AuthClaims, input: MeetingInput): Promise<Meeting> {
    void claims;
    void input;
    throw new Error("read-only eval adapter");
  }

  async meeting(claims: AuthClaims, id: string): Promise<Meeting | null> {
    const found = this.corpus.meetings.find(
      (m) => m.workspaceId === claims.workspaceId && toUuid(m.id) === id,
    );
    if (!found) return null;
    return this.mapMeeting(found);
  }

  async meetings(claims: AuthClaims): Promise<Meeting[]> {
    return this.corpus.meetings
      .filter((m) => m.workspaceId === claims.workspaceId)
      .map((m) => this.mapMeeting(m));
  }

  private mapMeeting(m: EvalCorpus["meetings"][number]): Meeting {
    return { id: toUuid(m.id), zoneId: m.zoneId, startedAt: Date.parse(m.occurredAt), transcript: m.transcript, summary: m.summary, decisions: m.decisions.map((text) => ({ text })) };
  }

  async saveChanges(claims: AuthClaims, changes: ProposedChange[]): Promise<void> {
    void claims;
    void changes;
    throw new Error("read-only eval adapter");
  }

  async change(claims: AuthClaims, id: string): Promise<ProposedChange | null> {
    void claims;
    void id;
    return null;
  }

  async changes(claims: AuthClaims, query: ProposedChangeQuery = {}): Promise<ProposedChange[]> {
    void claims;
    void query;
    return [];
  }

  async approveChange(claims: AuthClaims, id: string): Promise<void> {
    void claims;
    void id;
    throw new Error("read-only eval adapter");
  }

  async rejectChange(claims: AuthClaims, id: string): Promise<void> {
    void claims;
    void id;
    throw new Error("read-only eval adapter");
  }

  async audit(claims: AuthClaims): Promise<AuditRow[]> {
    void claims;
    return [];
  }

  async saveChat(claims: AuthClaims, input: { name: string; text: string }): Promise<ChatMessage> {
    void claims;
    void input;
    throw new Error("read-only eval adapter");
  }

  async chat(claims: AuthClaims, limit?: number): Promise<ChatMessage[]> {
    void claims;
    void limit;
    return [];
  }
}
