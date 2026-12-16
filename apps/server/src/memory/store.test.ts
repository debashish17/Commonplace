import { describe, expect, it } from "vitest";
import type { AuthClaims } from "@office/shared";
import { recordDocument } from "./documents.js";
import { createInMemoryMemoryStore } from "./store.js";

const CLAIMS: AuthClaims = { userId: "dev-maya", name: "Maya", workspaceId: "northwind-demo" };
const OTHER: AuthClaims = { userId: "u2", name: "Intruder", workspaceId: "other-workspace" };
const MEETING_A = "11111111-1111-4111-8111-00000000000a";
const MEETING_B = "11111111-1111-4111-8111-00000000000b";
const PROJECT_A = "11111111-1111-4111-8111-0000000000aa";

describe("authorised memory store (V2-1C)", () => {
  it("keeps same-room unrelated meetings distinct and links explicit", async () => {
    const store = createInMemoryMemoryStore();
    await store.registerSource!(CLAIMS, "meeting", MEETING_A);
    await store.registerSource!(CLAIMS, "meeting", MEETING_B);
    await store.registerSource!(CLAIMS, "project", PROJECT_A);
    await store.upsertDocuments(CLAIMS, [
      recordDocument(CLAIMS.workspaceId, "meeting", MEETING_A, 1, "statement", "Acme sync A"),
      recordDocument(CLAIMS.workspaceId, "meeting", MEETING_B, 1, "statement", "Northwind sync B"),
    ]);
    await store.addLink(CLAIMS, {
      workspaceId: CLAIMS.workspaceId,
      meetingId: MEETING_A,
      entityKind: "project",
      entityId: PROJECT_A,
      confidence: "explicit",
      source: "record-link",
    });
    expect(await store.linksForMeeting(CLAIMS, MEETING_B)).toEqual([]);
    expect((await store.linksForMeeting(CLAIMS, MEETING_A)).length).toBe(1);
    expect((await store.documents(CLAIMS)).length).toBe(2);
  });

  it("scopes by workspace and never stores private notes", async () => {
    const store = createInMemoryMemoryStore();
    await store.registerSource!(CLAIMS, "meeting", MEETING_A);
    await store.registerSource!(CLAIMS, "project", PROJECT_A);
    await store.upsertDocuments(CLAIMS, [
      recordDocument(CLAIMS.workspaceId, "meeting", MEETING_A, 1, "statement", "Private note text must not index"),
    ]);
    expect(await store.documents(OTHER)).toEqual([]);
    await expect(
      store.upsertDocuments(CLAIMS, [
        { ...recordDocument(CLAIMS.workspaceId, "meeting", MEETING_A, 1, "statement", "x"), sourceType: "note" as never },
      ]),
    ).rejects.toThrow();
    // Unresolved associations stay unresolved (no row).
    await store.addLink(CLAIMS, {
      workspaceId: CLAIMS.workspaceId,
      meetingId: MEETING_A,
      entityKind: "project",
      entityId: PROJECT_A,
      confidence: "unresolved",
      source: "record-link",
    });
    expect((await store.linksForMeeting(CLAIMS, MEETING_A)).length).toBe(0);
    await expect(store.addLink(OTHER, {
      workspaceId: CLAIMS.workspaceId,
      meetingId: MEETING_A,
      entityKind: "project",
      entityId: PROJECT_A,
      confidence: "explicit",
      source: "record-link",
    })).rejects.toThrow();
  });
});
