import {
  approvalBlockers,
  zoneDisplayName,
  DEMO_ACCOUNT,
  DEMO_COMMITMENT,
  DEMO_CONTACT,
  DEMO_MILESTONE,
  DEMO_PEOPLE,
  DEMO_PROJECT,
  DEMO_TASKS,
  FIXTURE_TRANSCRIPTS,
  MeetingCreate,
  acmeSyncExpected,
  type Account,
  type AccountStatus,
  type CreateAccountRequest,
  type CreateProjectRequest,
  type OfficeRecords,
  type Project,
  type AskResult,
  type Commitment,
  type DayItem,
  type Meeting,
  type MeetingProcessResult,
  type Milestone,
  type MyDay,
  type PersonRef,
  type ProjectStatus,
  type ProposedChange,
  type Task,
} from "@office/shared";
import type { OfficeApi } from "./types.js";
import { MockBookingsApi, bookingsApi } from "./bookings.js";

function people(): PersonRef[] {
  return DEMO_PEOPLE.map((p) => ({ id: p.key, name: p.name }));
}

function personName(id: string | null): string {
  return DEMO_PEOPLE.find((p) => p.key === id)?.name ?? id ?? "Unassigned";
}

const ISO_DATE = /\d{4}-\d{2}-\d{2}/;
const HEDGE = /\b(could|maybe|might|consider|suggest|idea|park it)\b/i;
const VAGUE_DATE = /\b(soon|next week|later|no rush|when possible)\b/i;

function cleanTitle(text: string): string {
  const stripped = text
    .trim()
    .replace(/\.+$/, "")
    .replace(/\s+by\s+\d{4}-\d{2}-\d{2}\s*\.?$/i, "")
    .replace(/\s+on\s+\d{4}-\d{2}-\d{2}\s*\.?$/i, "")
    .trim()
    .replace(/\.+$/, "");
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

function personKeyByName(name: string | null): string | null {
  if (!name) return null;
  const wanted = name.trim().toLowerCase();
  return DEMO_PEOPLE.find((p) => p.name.toLowerCase() === wanted || p.key === wanted)?.key ?? null;
}

/**
 * The in-memory `OfficeApi` over the shared demo data: the default in development and in
 * tests (`index.ts`). Approve and reject change the mock records; ask answers the demo
 * status question from the current records and abstains otherwise.
 */
export class MockOfficeApi implements OfficeApi {
  private milestone: Milestone = structuredClone(DEMO_MILESTONE);
  private tasks: Task[] = structuredClone(DEMO_TASKS);
  private commitments: Commitment[] = [structuredClone(DEMO_COMMITMENT)];
  private readonly meetings: Meeting[] = [];
  /** Customers and projects added in this session, after the demo ones. */
  private readonly addedAccounts: Account[] = [];
  private readonly addedProjects: Project[] = [];
  private readonly changes: ProposedChange[] = [];
  /** Phase 3: submitted idempotency keys -> original meeting id (replay-safe). */
  private readonly requestKeys = new Map<string, string>();

  private get commitment(): Commitment {
    const found = this.commitments.find((c) => c.id === DEMO_COMMITMENT.id);
    if (!found) {
      throw new Error("the demo commitment is missing");
    }
    return found;
  }

  async myDay(): Promise<MyDay> {
    const items: DayItem[] = [];
    for (const task of this.tasks) {
      if (task.status === "done") {
        continue;
      }
      const blocked = task.status === "blocked" && task.blockedReason ? `, blocked: ${task.blockedReason}` : "";
      items.push({
        id: task.id,
        kind: "task",
        title: task.title,
        reason: `Owned by ${personName(task.ownerId)}, due ${task.dueDate ?? "no date"}${blocked}`,
        dueDate: task.dueDate,
      });
    }
    if (this.commitment.dueDate) {
      items.push({
        id: this.commitment.id,
        kind: "followup",
        title: this.commitment.text,
        reason: `Committed to ${DEMO_ACCOUNT.name}, due ${this.commitment.dueDate}`,
        dueDate: this.commitment.dueDate,
      });
    }
    for (const meeting of this.meetings) {
      items.push({
        id: meeting.id,
        kind: "meeting",
        title: `Meeting in ${zoneDisplayName(meeting.zoneId)}`,
        reason: meeting.summary,
        dueDate: null,
      });
    }
    return { items };
  }

  async records(): Promise<OfficeRecords> {
    const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);
    return structuredClone({
      accounts: [DEMO_ACCOUNT, ...this.addedAccounts].sort(byName),
      projects: [DEMO_PROJECT, ...this.addedProjects].sort(byName),
    });
  }

  async createAccount(input: CreateAccountRequest): Promise<Account> {
    const { accounts } = await this.records();
    if (accounts.some((a) => a.name.toLowerCase() === input.name.trim().toLowerCase())) {
      throw new Error(`a customer named "${input.name}" already exists`);
    }
    const account: Account = { id: crypto.randomUUID(), name: input.name.trim(), dealStage: input.dealStage.trim(), ownerId: "maya" };
    this.addedAccounts.push(account);
    return structuredClone(account);
  }

  async createProject(input: CreateProjectRequest): Promise<Project> {
    const { accounts, projects } = await this.records();
    if (!accounts.some((a) => a.id === input.accountId)) {
      throw new Error(`unknown customer ${input.accountId}`);
    }
    if (projects.some((p) => p.name.toLowerCase() === input.name.trim().toLowerCase())) {
      throw new Error(`a project named "${input.name}" already exists`);
    }
    const project: Project = { id: crypto.randomUUID(), accountId: input.accountId, name: input.name.trim(), ownerId: "maya" };
    this.addedProjects.push(project);
    return structuredClone(project);
  }

  async projectStatus(id: string): Promise<ProjectStatus> {
    const added = this.addedProjects.find((p) => p.id === id);
    if (added) {
      return { project: structuredClone(added), milestones: [], tasks: [], decisions: [], people: people() };
    }
    if (id !== DEMO_PROJECT.id) {
      throw new Error(`unknown project ${id}`);
    }
    return {
      project: structuredClone(DEMO_PROJECT),
      milestones: [structuredClone(this.milestone)],
      tasks: structuredClone(this.tasks),
      decisions: this.meetings.flatMap((m) =>
        m.decisions.map((d) => ({ text: d.text, meetingId: m.id })),
      ),
      people: people(),
    };
  }

  async accountStatus(id: string): Promise<AccountStatus> {
    const added = this.addedAccounts.find((a) => a.id === id);
    if (added) {
      return { account: structuredClone(added), contacts: [], commitments: [], openTasks: [], recentMeetings: [], people: people() };
    }
    if (id !== DEMO_ACCOUNT.id) {
      throw new Error(`unknown account ${id}`);
    }
    const projectIds = new Set([DEMO_PROJECT.id]);
    return {
      account: structuredClone(DEMO_ACCOUNT),
      contacts: [structuredClone(DEMO_CONTACT)],
      commitments: structuredClone(this.commitments),
      openTasks: structuredClone(
        this.tasks.filter((t) => t.status !== "done" && t.projectId !== null && projectIds.has(t.projectId)),
      ),
      recentMeetings: this.meetings.map((m) => ({
        id: m.id,
        zoneId: m.zoneId,
        startedAt: m.startedAt,
        summary: m.summary,
      })),
      people: people(),
    };
  }

  async listPending(meetingId?: string): Promise<ProposedChange[]> {
    return structuredClone(
      this.changes.filter(
        (c) => c.status === "pending" && (meetingId === undefined || c.sourceMeetingId === meetingId),
      ),
    );
  }

  async processMeeting(input: MeetingCreate): Promise<MeetingProcessResult> {
    const created = MeetingCreate.parse(input);
    // V2-3B.2 named live end: offline there is no server session to
    // supplant from, so this can never fabricate a meeting — it answers
    // like the server's no-speech rejection and the caller's local copy
    // survives as explicit-review recovery text.
    if ("liveEnd" in created) {
      const originalId = this.requestKeys.get(created.liveEnd.sessionId);
      if (originalId !== undefined) {
        return {
          meetingId: originalId,
          proposedChanges: structuredClone(this.changes.filter((c) => c.sourceMeetingId === originalId)),
        };
      }
      throw Object.assign(new Error("no speech was captured"), {
        status: 400,
        code: "bad_request",
      });
    }
    if (created.idempotencyKey !== undefined) {
      const originalId = this.requestKeys.get(created.idempotencyKey);
      if (originalId !== undefined) {
        return {
          meetingId: originalId,
          proposedChanges: structuredClone(this.changes.filter((c) => c.sourceMeetingId === originalId)),
        };
      }
    }
    const meeting: Meeting = {
      id: crypto.randomUUID(),
      zoneId: created.zoneId,
      startedAt: Date.now(),
      transcript: "fixture" in created ? FIXTURE_TRANSCRIPTS[created.fixture] : created.transcript,
      summary: "",
      decisions: [],
    };
    // P6-B offline parity: a booked meeting stores the mock booking's agenda.
    if (created.bookingId && bookingsApi instanceof MockBookingsApi) {
      const booking = (await bookingsApi.listOpen()).find((item) => item.id === created.bookingId);
      if (booking?.agenda) {
        meeting.agenda = booking.agenda;
      }
    }
    let proposedChanges: ProposedChange[] = [];
    if ("fixture" in created) {
      meeting.summary = "Acme sync: go-live moves to 22 Nov, the webhook fix moves to Arjun, Maya notifies Acme.";
      meeting.decisions = [
        { text: "Move go-live to 22 November" },
        { text: "Reassign the webhook fix to Arjun" },
        { text: "Maya notifies Acme of the new date" },
      ];
      proposedChanges = acmeSyncExpected(meeting.id);
      this.changes.push(...structuredClone(proposedChanges));
    } else {
      meeting.summary = created.transcript.split("\n")[0].slice(0, 200);
      proposedChanges = this.extractFromTranscript(meeting.id, created.transcript);
      this.changes.push(...structuredClone(proposedChanges));
    }
    if (created.idempotencyKey !== undefined) {
      this.requestKeys.set(created.idempotencyKey, meeting.id);
    }
    this.meetings.push(structuredClone(meeting));
    return { meetingId: meeting.id, proposedChanges: structuredClone(proposedChanges) };
  }

  /**
   * Phase 3 offline extraction: a small deterministic reader for plain
   * speaker lines (`Name: I'll …`, `Name: <other> will …`, `move go-live
   * to <ISO date>`, `commit/promise … Acme …`). It exists so the paste →
   * proposals → approval workflow works with no server and no model; the
   * server + LLM path is the primary extraction. Every proposal carries
   * the exact line it came from as evidence; hedged lines become
   * suggestions, never decisions.
   */
  private extractFromTranscript(meetingId: string, transcript: string): ProposedChange[] {
    const changes: ProposedChange[] = [];
    const seenTitles = new Set<string>();
    let offset = 0;
    for (const rawLine of transcript.split("\n")) {
      const lineStart = offset;
      offset += rawLine.length + 1;
      const match = /^([A-Za-z][A-Za-z0-9 .'_’-]{0,39}):\s(.*)$/.exec(rawLine);
      if (!match) continue;
      const speaker = match[1].trim();
      const text = match[2];
      const textStart = lineStart + rawLine.indexOf(text);
      const quote = text.trim();
      if (!quote) continue;
      const evidence = [{
        quote,
        start: textStart + (text.length - text.trimStart().length),
        end: textStart + (text.length - text.trimStart().length) + quote.length,
        speaker,
      }];
      const dateMatch = ISO_DATE.exec(text);
      const dueDate = dateMatch ? dateMatch[0] : undefined;
      const kind = HEDGE.test(text) ? "suggestion" as const : "decision" as const;

      const milestoneMove = /\bmove\b/i.test(text) && /\bgo-live\b/i.test(text) && dueDate !== undefined;
      if (milestoneMove) {
        changes.push({
          id: crypto.randomUUID(),
          type: "milestone_date",
          status: "pending",
          targetId: this.milestone.id,
          before: { targetDate: this.milestone.targetDate },
          after: { targetDate: dueDate },
          needsReview: kind === "suggestion",
          sourceMeetingId: meetingId,
          kind,
          evidence,
        });
        continue;
      }

      if (/\bacme\b/i.test(text) && /\b(commit|promise|assure|guarantee)\b/i.test(text)) {
        changes.push({
          id: crypto.randomUUID(),
          type: "commitment_create",
          status: "pending",
          targetId: null,
          before: null,
          after: {
            accountId: DEMO_ACCOUNT.id,
            text: cleanTitle(text.replace(/^(i\s+)?(commit|promise|assure|guarantee)\s+(to\s+)?(acme corp\s+)?(to\s+)?/i, "")),
            dueDate: dueDate ?? null,
          },
          needsReview: false,
          sourceMeetingId: meetingId,
          kind: "commitment",
          evidence,
          ...(dueDate === undefined && VAGUE_DATE.test(text) ? { unresolvedFields: ["date" as const] } : {}),
        });
        continue;
      }

      let title: string | null = null;
      let ownerName: string | null = null;
      const ill = /^I'll\s+(.+)$/i.exec(text);
      const willMatch = /^([A-Z][a-z]+)\s+will\s+(.+)$/.exec(text);
      const someone = /^Someone should\s+(.+)$/i.exec(text);
      if (ill) {
        title = cleanTitle(ill[1]);
        ownerName = speaker;
      } else if (willMatch) {
        title = cleanTitle(willMatch[2]);
        ownerName = willMatch[1];
      } else if (someone) {
        title = cleanTitle(someone[1]);
        ownerName = null;
      }
      if (title === null) continue;
      const dedupeKey = title.toLowerCase();
      if (seenTitles.has(dedupeKey)) continue;
      seenTitles.add(dedupeKey);

      const ownerId = personKeyByName(ownerName);
      const unresolved: Array<"owner" | "date"> = [];
      if (ownerId === null) unresolved.push("owner");
      if (dueDate === undefined && VAGUE_DATE.test(text)) unresolved.push("date");
      changes.push({
        id: crypto.randomUUID(),
        type: "task_create",
        status: "pending",
        targetId: null,
        before: null,
        after: {
          title,
          ownerId,
          projectId: DEMO_PROJECT.id,
          status: "todo",
          ...(dueDate !== undefined ? { dueDate } : {}),
        },
        needsReview: unresolved.length > 0 || kind === "suggestion",
        sourceMeetingId: meetingId,
        kind,
        evidence,
        ...(unresolved.length > 0 ? { unresolvedFields: unresolved } : {}),
      });
    }
    // Conflicting milestone moves in one paste: flag both, like the server.
    const milestoneChanges = changes.filter((c) => c.type === "milestone_date");
    for (const change of milestoneChanges) {
      const others = milestoneChanges.filter(
        (o) => o.id !== change.id && o.after["targetDate"] !== change.after["targetDate"],
      );
      if (others.length > 0) {
        change.conflictsWith = others.map((o) => o.id);
        change.unresolvedFields = [...new Set([...(change.unresolvedFields ?? []), "conflict" as const])];
        change.needsReview = true;
      }
    }
    return changes;
  }

  async approve(id: string): Promise<void> {
    const change = this.pendingChange(id);
    const pendingIds = new Set(this.changes.filter((c) => c.status === "pending").map((c) => c.id));
    const blockers = approvalBlockers(change, pendingIds);
    if (blockers.length > 0) {
      throw new Error(`change ${id} needs clarification before approval (${blockers.join("; ")})`);
    }
    this.applyChange(change);
    change.status = "approved";
  }

  async reject(id: string): Promise<void> {
    this.pendingChange(id).status = "rejected";
  }

  async ask(question: string): Promise<AskResult> {
    const q = question.toLowerCase();
    const isStatus = q.includes("acme") && (
      q.includes("status") ||
      q.includes("integration") ||
      q.includes("go-live") ||
      q.includes("go live") ||
      q.includes("golive")
    );
    if (!isStatus) {
      return { answer: "I don't have a record of that.", abstained: true, sources: [] };
    }
    const webhook = this.tasks.find((t) => t.title === "Fix webhook signature validation");
    const answer =
      `The ${DEMO_PROJECT.name} go-live is ${this.milestone.targetDate} (${this.milestone.status}). ` +
      `Commitment: ${this.commitment.text}.` +
      (webhook ? ` "${webhook.title}" is ${webhook.status}, owned by ${personName(webhook.ownerId)}.` : "");
    return {
      answer,
      abstained: false,
      sources: [
        { type: "milestone", id: this.milestone.id, label: this.milestone.name },
        { type: "commitment", id: this.commitment.id, label: this.commitment.text },
        ...(webhook ? [{ type: "task" as const, id: webhook.id, label: webhook.title }] : []),
      ],
    };
  }

  async meeting(id: string): Promise<Meeting> {
    const meeting = this.meetings.find((m) => m.id === id);
    if (!meeting) {
      throw new Error(`unknown meeting ${id}`);
    }
    return structuredClone(meeting);
  }

  private pendingChange(id: string): ProposedChange {
    const change = this.changes.find((c) => c.id === id);
    if (!change) {
      throw new Error(`unknown change ${id}`);
    }
    if (change.status !== "pending") {
      throw new Error(`change ${id} is no longer pending`);
    }
    return change;
  }

  private applyChange(change: ProposedChange): void {
    const after = change.after as Record<string, unknown>;
    switch (change.type) {
      case "milestone_date":
        if (change.targetId === this.milestone.id) {
          this.milestone.targetDate = after["targetDate"] as string;
          this.milestone.sourceMeetingId = change.sourceMeetingId;
        }
        break;
      case "commitment_update":
        if (change.targetId === this.commitment.id) {
          if (after["text"] !== undefined) {
            this.commitment.text = after["text"] as string;
          }
          if (after["dueDate"] !== undefined) {
            this.commitment.dueDate = after["dueDate"] as string | null;
          }
          this.commitment.sourceMeetingId = change.sourceMeetingId;
        }
        break;
      case "commitment_create":
        this.commitments.push({
          id: crypto.randomUUID(),
          accountId: after["accountId"] as string,
          text: after["text"] as string,
          dueDate: (after["dueDate"] as string | null | undefined) ?? null,
          linkedTaskId: (after["linkedTaskId"] as string | null | undefined) ?? null,
          linkedMilestoneId: (after["linkedMilestoneId"] as string | null | undefined) ?? null,
          sourceMeetingId: change.sourceMeetingId,
        });
        break;
      case "task_create":
        this.tasks.push({
          id: crypto.randomUUID(),
          projectId: (after["projectId"] as string | null | undefined) ?? null,
          accountId: (after["accountId"] as string | null | undefined) ?? null,
          title: after["title"] as string,
          ownerId: (after["ownerId"] as string | null | undefined) ?? null,
          dueDate: (after["dueDate"] as string | null | undefined) ?? null,
          status: (after["status"] as Task["status"] | undefined) ?? "todo",
          blockedReason: null,
          sourceMeetingId: change.sourceMeetingId,
        });
        break;
      case "task_update": {
        const task = this.tasks.find((t) => t.id === change.targetId);
        if (task) {
          if (after["title"] !== undefined) {
            task.title = after["title"] as string;
          }
          if (after["ownerId"] !== undefined) {
            task.ownerId = after["ownerId"] as string | null;
          }
          if (after["dueDate"] !== undefined) {
            task.dueDate = after["dueDate"] as string | null;
          }
          if (after["status"] !== undefined) {
            task.status = after["status"] as Task["status"];
          }
          task.sourceMeetingId = change.sourceMeetingId;
        }
        break;
      }
      case "task_reassign": {
        const task = this.tasks.find((t) => t.id === change.targetId);
        if (task) {
          task.ownerId = after["ownerId"] as string;
          task.sourceMeetingId = change.sourceMeetingId;
        }
        break;
      }
    }
  }
}

export function createMockApi(): OfficeApi {
  return new MockOfficeApi();
}
