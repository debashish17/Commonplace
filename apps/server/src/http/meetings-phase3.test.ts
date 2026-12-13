import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  DEMO_MILESTONE,
  DEMO_PROJECT,
  WORKSPACE_ID,
  spanMatchesTranscript,
  type MeetingProcessResult,
  type ProposedChange,
} from "@office/shared";
import { afterEach, describe, expect, it } from "vitest";
import type { Deps } from "../deps.js";
import { buildDeps } from "../deps.js";
import { loadEnv } from "../env.js";
import type { LlmClient } from "../llm/types.js";
import { httpRoutes } from "./routes.js";

const MAYA = { Authorization: "Bearer dev:Maya" };
const JSON_HEADERS = { ...MAYA, "Content-Type": "application/json" };

const servers: Server[] = [];
afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop()!;
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

async function boot(
  mutate?: (deps: Deps) => void,
  env: NodeJS.ProcessEnv = {},
): Promise<{ deps: Deps; base: string }> {
  const deps = buildDeps(loadEnv(env));
  mutate?.(deps);
  const app = express();
  app.use(express.json());
  httpRoutes(app, deps);
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  return { deps, base: `http://127.0.0.1:${port}` };
}

async function postMeeting(base: string, body: unknown): Promise<{ status: number; body: MeetingProcessResult }> {
  const res = await fetch(`${base}/meetings`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as MeetingProcessResult };
}

describe("http meetings Phase 3", () => {
  it("replays the same idempotency key instead of multiplying proposals, without suppressing independent meetings", async () => {
    const { base } = await boot();
    const first = await postMeeting(base, {
      zoneId: "acme_room",
      fixture: "acme-sync",
      idempotencyKey: "attempt-replay-1",
    });
    expect(first.status).toBe(201);
    expect(first.body.proposedChanges).toHaveLength(4);

    const replay = await postMeeting(base, {
      zoneId: "acme_room",
      fixture: "acme-sync",
      idempotencyKey: "attempt-replay-1",
    });
    expect(replay.status).toBe(200);
    expect(replay.body.meetingId).toBe(first.body.meetingId);
    expect(replay.body.proposedChanges.map((c) => c.id).sort()).toEqual(
      first.body.proposedChanges.map((c) => c.id).sort(),
    );

    const independent = await postMeeting(base, {
      zoneId: "acme_room",
      fixture: "acme-sync",
      idempotencyKey: "attempt-replay-2",
    });
    expect(independent.status).toBe(201);
    expect(independent.body.meetingId).not.toBe(first.body.meetingId);
    expect(independent.body.proposedChanges).toHaveLength(4);
  });

  it("concurrent keyed submissions single-winner: one meeting, one proposal set, original ids returned to both", async () => {
    const { base } = await boot();
    const body = { zoneId: "acme_room", fixture: "acme-sync", idempotencyKey: "attempt-concurrent-1" };
    const [a, b] = await Promise.all([postMeeting(base, body), postMeeting(base, body)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.meetingId).toBe(b.body.meetingId);
    expect(a.body.proposedChanges.map((c) => c.id).sort()).toEqual(
      b.body.proposedChanges.map((c) => c.id).sort(),
    );

    const pending = (await (
      await fetch(`${base}/proposed-changes?status=pending&meetingId=${a.body.meetingId}`, { headers: MAYA })
    ).json()) as { changes: unknown[] };
    expect(pending.changes).toHaveLength(4);
  });

  it("turns a pasted transcript into evidence-backed pending changes that approval applies", async () => {
    const transcript = "Arjun: I'll write up the status page idea by 2026-12-05.";
    const scripted: LlmClient = {
      extractMeeting: async () => ({
        summary: "Status page idea noted.",
        decisions: [],
        tasks: [{
          title: "Write up the status page idea",
          ownerName: "Arjun",
          dueDate: "2026-12-05",
          action: "create",
          kind: "suggestion",
          evidence: [{ quote: "I'll write up the status page idea by 2026-12-05." }],
        }],
        commitments: [],
        milestoneChanges: [],
      }),
      answer: async () => ({ answer: "", sourceIds: [] }),
    };
    const { base } = await boot((deps) => {
      deps.llm = scripted;
    });

    const created = await postMeeting(base, {
      zoneId: "acme_room",
      transcript,
      idempotencyKey: "paste-1",
    });
    expect(created.status).toBe(201);
    expect(created.body.proposedChanges).toHaveLength(1);
    const change = created.body.proposedChanges[0];
    expect(change.kind).toBe("suggestion");
    expect(change.evidence).toHaveLength(1);
    expect(spanMatchesTranscript(transcript, change.evidence![0])).toBe(true);
    expect(change.evidence![0].speaker).toBe("Arjun");

    const approved = await fetch(`${base}/proposed-changes/${change.id}/approve`, {
      method: "POST",
      headers: MAYA,
    });
    expect(approved.status).toBe(200);

    const project = (await (
      await fetch(`${base}/projects/${DEMO_PROJECT.id}/status`, { headers: MAYA })
    ).json()) as { tasks: Array<{ title: string; ownerId: string | null }> };
    expect(
      project.tasks.some((t) => t.title === "Write up the status page idea" && t.ownerId === "arjun"),
    ).toBe(true);
  });

  it("refuses approval of a conflicting proposal over HTTP and leaves the record unchanged", async () => {
    const { deps, base } = await boot();
    const claims = await deps.auth.verify("dev:Maya");
    const meeting = await deps.repo.createMeeting(claims, {
      zoneId: "acme_room",
      transcript: "Maya: Move go-live to 22 November 2026. Arjun: Move go-live to 29 November 2026.",
      summary: "Conflict.",
      decisions: [],
    });
    const conflicted: ProposedChange = {
      id: "00000000-0000-4000-8000-0000000000c1",
      type: "milestone_date",
      status: "pending",
      targetId: DEMO_MILESTONE.id,
      before: { targetDate: "2026-11-15" },
      after: { targetDate: "2026-11-22" },
      needsReview: true,
      sourceMeetingId: meeting.id,
      kind: "decision",
      unresolvedFields: ["conflict"],
      conflictsWith: ["00000000-0000-4000-8000-0000000000c2"],
    };
    const otherSide: ProposedChange = {
      ...conflicted,
      id: "00000000-0000-4000-8000-0000000000c2",
      after: { targetDate: "2026-11-29" },
      conflictsWith: [conflicted.id],
    };
    await deps.repo.saveChanges(claims, [conflicted, otherSide]);

    const res = await fetch(`${base}/proposed-changes/${conflicted.id}/approve`, {
      method: "POST",
      headers: MAYA,
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string; blockers: string[] };
    expect(body.error).toBe("approval_blocked");
    expect(body.blockers.join(" ")).toContain("conflicts");

    const project = (await (
      await fetch(`${base}/projects/${DEMO_PROJECT.id}/status`, { headers: MAYA })
    ).json()) as { milestones: Array<{ id: string; targetDate: string }> };
    expect(project.milestones.find((m) => m.id === DEMO_MILESTONE.id)?.targetDate).toBe("2026-11-15");
  });

  // Phase 4 meeting-links repair: ordinary submissions persist exactly the
  // validated project link (room context or existing-target project); the
  // memory store Ask reads links through carries them, with no fuzz.
  async function linksFor(deps: Deps, meetingId: string) {
    if (!deps.memory) throw new Error("memory store must be wired");
    const claims = await deps.auth.verify("dev:Maya");
    return deps.memory.linksForMeeting(claims, meetingId);
  }

  it("links a fixture meeting in the account room via its targets' project, once, across replay and for an independent meeting", async () => {
    const { deps, base } = await boot(undefined, { V2_ENABLED: "1" });
    const first = await postMeeting(base, {
      zoneId: "acme_room",
      fixture: "acme-sync",
      idempotencyKey: "links-target-1",
    });
    expect(first.status).toBe(201);
    expect(await linksFor(deps, first.body.meetingId)).toEqual([
      {
        workspaceId: WORKSPACE_ID,
        meetingId: first.body.meetingId,
        entityKind: "project",
        entityId: DEMO_PROJECT.id,
        confidence: "explicit",
        source: "record-link",
      },
    ]);

    const replay = await postMeeting(base, {
      zoneId: "acme_room",
      fixture: "acme-sync",
      idempotencyKey: "links-target-1",
    });
    expect(replay.body.meetingId).toBe(first.body.meetingId);
    expect(await linksFor(deps, first.body.meetingId)).toHaveLength(1);

    const independent = await postMeeting(base, {
      zoneId: "acme_room",
      fixture: "acme-sync",
      idempotencyKey: "links-target-2",
    });
    expect(independent.status).toBe(201);
    expect(independent.body.meetingId).not.toBe(first.body.meetingId);
    expect(await linksFor(deps, independent.body.meetingId)).toHaveLength(1);
  });

  it("links an arbitrary transcript submitted in the project room via validated room context", async () => {
    const { deps, base } = await boot(undefined, { V2_ENABLED: "1" });
    const created = await postMeeting(base, {
      zoneId: "project_room",
      transcript: "Maya: The Acme Payments Integration work is blocked on the vendor slot.",
      idempotencyKey: "links-room-1",
    });
    expect(created.status).toBe(201);
    expect(await linksFor(deps, created.body.meetingId)).toEqual([
      {
        workspaceId: WORKSPACE_ID,
        meetingId: created.body.meetingId,
        entityKind: "project",
        entityId: DEMO_PROJECT.id,
        confidence: "explicit",
        source: "validated-context",
      },
    ]);
  });

  it("does not treat a new task's proposed home as evidence for a general meeting", async () => {
    const quote = "Review the invoice totals.";
    const { deps, base } = await boot((d) => {
      d.llm = {
        extractMeeting: async () => ({
          summary: quote, decisions: [], commitments: [], milestoneChanges: [],
          tasks: [{ action: "create", title: "Review the invoice totals", evidence: [{ quote }] }],
        }),
        answer: async () => ({ answer: "", sourceIds: [] }),
      };
    }, { V2_ENABLED: "1" });
    const result = await postMeeting(base, { zoneId: "meeting_a", transcript: "Maya: " + quote });
    expect(result.status).toBe(201);
    expect(result.body.proposedChanges[0]).toMatchObject({
      type: "task_create", after: { projectId: DEMO_PROJECT.id }, needsReview: true,
    });
    expect(await linksFor(deps, result.body.meetingId)).toEqual([]);
  });

  it("keeps unresolved contexts unlinked: no fuzzy transcript match, no account-room expansion", async () => {
    const { deps, base } = await boot(undefined, { V2_ENABLED: "1" });
    const unzoned = await postMeeting(base, {
      zoneId: "meeting_a",
      transcript: "Maya: The Acme Payments Integration work is blocked on the vendor slot.",
      idempotencyKey: "links-unresolved-1",
    });
    expect(unzoned.status).toBe(201);
    expect(await linksFor(deps, unzoned.body.meetingId)).toEqual([]);

    const accountRoom = await postMeeting(base, {
      zoneId: "acme_room",
      transcript: "Arjun: The Acme Payments Integration work is blocked on the vendor slot.",
      idempotencyKey: "links-unresolved-2",
    });
    expect(accountRoom.status).toBe(201);
    expect(await linksFor(deps, accountRoom.body.meetingId)).toEqual([]);
  });

  it("concurrent same-key submissions produce exactly one link on the winner", async () => {
    const { deps, base } = await boot(undefined, { V2_ENABLED: "1" });
    const body = { zoneId: "project_room", fixture: "acme-sync", idempotencyKey: "links-concurrent-1" };
    const [a, b] = await Promise.all([postMeeting(base, body), postMeeting(base, body)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.meetingId).toBe(b.body.meetingId);
    expect(await linksFor(deps, a.body.meetingId)).toHaveLength(1);

    // Workspace isolation: another workspace's claims see no links.
    const foreign = await deps.memory!.linksForMeeting(
      { userId: "maya", name: "Maya", workspaceId: "another-workspace" },
      a.body.meetingId,
    );
    expect(foreign).toEqual([]);
  });
});
