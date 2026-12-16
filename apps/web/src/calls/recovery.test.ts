import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_LOOK, type PlayerView } from "@office/shared";
import { useNet } from "../net/store.js";
import { clearCaptions, useCaptions } from "./captions/store.js";
import {
  captureRecoveryBinding,
  discardRecovery,
  isStaleBinding,
  preserveRecovery,
  recoveryIdFor,
  updateRecoveryText,
  useRecoveries,
  type RecoveryBinding,
} from "./recovery.js";

function setSelf(userId: string | null): void {
  if (userId === null) {
    useNet.setState({ status: "offline", selfId: null, players: {}, npcs: {}, chat: [] });
    return;
  }
  const self: PlayerView = {
    id: "self",
    userId,
    name: "Maya",
    look: DEFAULT_LOOK,
    x: 15,
    z: 3,
    facing: 0,
    pose: "stand",
    speed: 0,
    activity: null,
    status: "available",
    zoneId: "acme_room",
    lastSeq: 0,
  };
  useNet.setState({
    status: "online",
    selfId: "self",
    players: { self },
    npcs: {},
    chat: [],
  });
}

function binding(overrides: Partial<RecoveryBinding> = {}): RecoveryBinding {
  return {
    workspaceId: "northwind-demo",
    userId: "user-maya",
    zoneId: "acme_room",
    sessionId: "live:session-a",
    ...overrides,
  };
}

beforeEach(() => {
  useRecoveries.getState().resetRecoveries();
  useCaptions.getState().clearCaptions();
  setSelf("user-maya");
});

describe("recovery binding", () => {
  it("binds a disconnect save to the departing user and rejects it for the next user", () => {
    setSelf(null);
    const origin = captureRecoveryBinding("acme_room", "live:session-a");
    expect(origin.userId).toBe("user-maya");
    preserveRecovery(origin, "offline draft");
    setSelf("user-maya");
    expect(useRecoveries.getState().recoveries).toHaveLength(1);
    setSelf("user-arjun");
    preserveRecovery(origin, "late callback");
    preserveRecovery(binding({ userId: null }), "unattributed callback");
    expect(useRecoveries.getState().recoveries).toEqual([]);
  });

  it("captures workspace, user, room and call at request time", () => {
    expect(captureRecoveryBinding("acme_room", "live:session-a")).toEqual({
      workspaceId: "northwind-demo",
      userId: "user-maya",
      zoneId: "acme_room",
      sessionId: "live:session-a",
      omittedFinals: 0,
    });
  });

  it("is stale only when a known current identity differs", () => {
    expect(isStaleBinding(binding())).toBe(false);
    expect(isStaleBinding(binding({ workspaceId: "someone-else" }))).toBe(true);
    expect(isStaleBinding(binding({ userId: "user-arjun" }))).toBe(true);
    // Identity unknown right now (e.g. the socket died with the server that
    // expired the session): not stale, so the copy is not thrown away.
    setSelf(null);
    expect(isStaleBinding(binding({ userId: "user-arjun" }))).toBe(false);
  });
});

describe("preserveRecovery", () => {
  it("parks text under its binding and ignores blank text", () => {
    preserveRecovery(binding(), "   ");
    expect(useRecoveries.getState().recoveries).toEqual([]);
    preserveRecovery(binding(), "Maya: go-live moves");
    const [entry] = useRecoveries.getState().recoveries;
    expect(entry).toMatchObject({
      workspaceId: "northwind-demo",
      userId: "user-maya",
      zoneId: "acme_room",
      sessionId: "live:session-a",
      text: "Maya: go-live moves",
      originalText: "Maya: go-live moves",
    });
    expect(entry.id).toBe(recoveryIdFor(binding()));
  });

  it("carries the omitted-final count captured at request time into the parked entry", () => {
    expect(captureRecoveryBinding("acme_room", "live:session-a", 3)).toMatchObject({
      omittedFinals: 3,
    });
    preserveRecovery(binding({ omittedFinals: 2 }), "Maya: prefix");
    expect(useRecoveries.getState().recoveries[0].omittedFinals).toBe(2);
    // A repeat failure reports the largest omission seen for this session.
    preserveRecovery(binding({ omittedFinals: 5 }), "Maya: prefix plus");
    expect(useRecoveries.getState().recoveries).toHaveLength(1);
    expect(useRecoveries.getState().recoveries[0].omittedFinals).toBe(5);
    // Entries parked by older callers without a count default to none omitted.
    preserveRecovery(binding({ sessionId: "live:session-c", omittedFinals: undefined }), "Maya: other");
    expect(useRecoveries.getState().recoveries[1].omittedFinals).toBe(0);
  });

  it("deduplicates repeat failures for one session, preserving edits", () => {
    preserveRecovery(binding(), "Maya: first attempt");
    // Repeat failure, still unedited: one entry, latest attempted text.
    preserveRecovery(binding(), "Maya: first attempt plus more");
    expect(useRecoveries.getState().recoveries).toHaveLength(1);
    expect(useRecoveries.getState().recoveries[0].text).toBe("Maya: first attempt plus more");

    // After the user edits, a repeat failure must not clobber the edit.
    const id = useRecoveries.getState().recoveries[0].id;
    updateRecoveryText(id, "Maya: reviewed and corrected");
    preserveRecovery(binding(), "Maya: server text again");
    expect(useRecoveries.getState().recoveries).toHaveLength(1);
    expect(useRecoveries.getState().recoveries[0].text).toBe("Maya: reviewed and corrected");
  });

  it("keeps independent recoveries for different sessions and rooms", () => {
    preserveRecovery(binding(), "Maya: from A");
    preserveRecovery(binding({ sessionId: "live:session-b", zoneId: "project_room" }), "Arjun: from B");
    const entries = useRecoveries.getState().recoveries;
    expect(entries).toHaveLength(2);
    expect(entries[0].zoneId).toBe("acme_room");
    expect(entries[1].zoneId).toBe("project_room");

    discardRecovery(entries[0].id);
    expect(useRecoveries.getState().recoveries).toHaveLength(1);
    expect(useRecoveries.getState().recoveries[0].zoneId).toBe("project_room");
  });

  it("drops a stale callback whose identity changed while in flight", () => {
    const captured = captureRecoveryBinding("acme_room", "live:session-a");
    setSelf("user-arjun");
    preserveRecovery(captured, "Maya: arrived too late");
    expect(useRecoveries.getState().recoveries).toEqual([]);
  });

  it("clears parked recoveries when the signed-in user changes", () => {
    preserveRecovery(binding(), "Maya: mine");
    setSelf("user-arjun");
    expect(useRecoveries.getState().recoveries).toEqual([]);
  });

  it("keeps recoveries while identity is merely unknown (offline)", () => {
    preserveRecovery(binding(), "Maya: mine");
    setSelf(null);
    expect(useRecoveries.getState().recoveries).toHaveLength(1);
  });

  it("survives ordinary caption cleanup", () => {
    preserveRecovery(binding(), "Maya: keep me");
    useCaptions.getState().pushCaption({ name: "Maya", text: "next call words", final: true, ts: 9 });
    clearCaptions();
    expect(useCaptions.getState().captions).toEqual([]);
    expect(useRecoveries.getState().recoveries).toHaveLength(1);
    expect(useRecoveries.getState().recoveries[0].text).toBe("Maya: keep me");
  });

  it("edits persist in the store across unmounts and room changes", () => {
    preserveRecovery(binding(), "Maya: draft");
    const id = useRecoveries.getState().recoveries[0].id;
    updateRecoveryText(id, "Maya: edited draft");
    // Walking to another room changes the avatar zone, not the user.
    const net = useNet.getState();
    const self = net.players[net.selfId!];
    useNet.setState({ players: { self: { ...self, zoneId: "project_room" } } });
    expect(useRecoveries.getState().recoveries[0].text).toBe("Maya: edited draft");
  });
});
