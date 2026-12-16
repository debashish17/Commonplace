import { describe, expect, it } from "vitest";
import { WORKSPACE_ID } from "@office/shared";
import { buildDeps } from "./deps.js";
import { loadEnv } from "./env.js";

describe("V2 dependency wiring", () => {
  it("exposes the same outbox that repository writes enqueue into", async () => {
    const deps = buildDeps(loadEnv({ V2_ENABLED: "true", AUTH_MODE: "dev" }));
    const claims = { userId: "dev-maya", name: "Maya", workspaceId: WORKSPACE_ID };
    const meeting = await deps.repo.createMeeting(claims, {
      zoneId: "acme_room", transcript: "Maya: review the date.", summary: "Date review", decisions: [],
    });
    const jobs = await deps.indexing?.backend.list(WORKSPACE_ID);
    expect(jobs).toHaveLength(1);
    expect(jobs?.[0]?.sourceId).toBe(meeting.id);
  });
});
