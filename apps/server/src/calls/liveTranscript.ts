import type { AuthClaims } from "@office/shared";
import type { ScopedCaptionOutcome } from "./transcript.js";

/**
 * Durable live-transcript store (V2-3B.2): the Postgres-backed
 * counterpart of the in-memory session transcript. The room resolves
 * sessions through this interface when Postgres is wired; without a
 * database the in-memory registry/store keep their exact behaviour.
 * Workspace and speaker always come from authenticated claims — never
 * from caption payloads. Track ids are consistency bindings only: a
 * client-supplied track id is not proof of media origin (there is no
 * hosted LiveKit verifier in this scope; see the 3B.2 report limits).
 */

/** Abandoned-draft retention: an active session with no activity for this long expires. */
export const LIVE_SESSION_DRAFT_TTL_MS = 24 * 60 * 60_000;

export interface LiveSessionInfo {
  sessionId: string;
  workspaceId: string;
  zoneId: string;
  state: "active" | "drained" | "closed" | "expired";
  segmentCount: number;
  overflowCount: number;
  gapCount: number;
  incomplete: boolean;
  lastActivityAt: number;
  meetingId: string | null;
}

export interface LiveEndView {
  transcript: string;
  incomplete: boolean;
  segmentCount: number;
  overflowCount: number;
  gapCount: number;
  participantUserIds: string[];
  state: LiveSessionInfo["state"];
}

export type LiveEndLookup =
  | { kind: "ok"; view: LiveEndView }
  | { kind: "unknown" }
  | { kind: "forbidden" };

export interface AppendFinalInput {
  zoneId: string;
  sessionId: string;
  segmentId: string;
  trackId: string;
  clientSeq: number;
  text: string;
  clientTs: number;
  startMs?: number;
  endMs?: number;
}

export interface LiveTranscriptLimits {
  maxSegments: number;
  maxChars: number;
}

export interface AdmitInput {
  zoneId: string;
  sessionId: string;
  /** Current office-room connection id the admission is bound to. */
  connectionId: string;
}

export type AdmitResult =
  | { ok: true; info: LiveSessionInfo }
  | { ok: false; reason: string };

export interface LiveTranscriptStore {
  /**
   * Adopt the zone's active session, reopen its unexpired drained one
   * for a bound participant, or mint a new one. Participant binding
   * happens ONLY with `admitParticipant: true` (the explicit token
   * endpoint); plain movement/announcement resolution never binds.
   */
  ensureSession(
    claims: AuthClaims,
    zoneId: string,
    options?: { admitParticipant?: boolean },
  ): Promise<LiveSessionInfo>;
  /**
   * Explicit call admission for one connection (listen-only included):
   * binds participant history and grants live delivery/caption
   * acceptance to that connection only. Reopens a drained session for
   * an existing participant. Never implicit.
   */
  admit(claims: AuthClaims, input: AdmitInput): Promise<AdmitResult>;
  /** Revoke one connection's admission (leave call/room); participant history remains. */
  revokeAdmission(claims: AuthClaims, input: AdmitInput): Promise<void>;
  /** Revoke every admission held by one connection. */
  revokeAdmissionsForConnection(workspaceId: string, userId: string, connectionId: string): Promise<void>;
  /** Revoke every admission for a session (close). */
  revokeSessionAdmissions(workspaceId: string, sessionId: string): Promise<void>;
  /** True when the connection currently holds a live admission for the session. */
  isAdmitted(claims: AuthClaims, input: AdmitInput): Promise<boolean>;
  /** The zone's active session without creating or binding anything. */
  resolveActiveSession(claims: AuthClaims, zoneId: string): Promise<LiveSessionInfo | null>;
  /** Zone emptied: active -> drained (still endable inside the drain window). */
  drainSession(claims: AuthClaims, zoneId: string, sessionId: string): Promise<boolean>;
  /** Validate binding, then commit one final transactionally (idempotent by segment identity). */
  appendFinal(claims: AuthClaims, input: AppendFinalInput, serverTs: number): Promise<ScopedCaptionOutcome>;
  /** Bind participant/track for interims and admission; writes no segment. */
  bindTrack(
    claims: AuthClaims,
    input: { zoneId: string; sessionId: string; trackId: string },
    serverTs: number,
  ): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** Participant-checked assembled transcript for the live-end path. */
  viewForEnd(claims: AuthClaims, zoneId: string, sessionId: string): Promise<LiveEndLookup>;
  /** Mark the session closed under its saved meeting (idempotent). */
  closeSession(claims: AuthClaims, zoneId: string, sessionId: string, meetingId: string): Promise<boolean>;
  /** Expire abandoned drafts (segments deleted, session tombstoned). Returns sessions expired. */
  sweepExpired(workspaceId?: string): Promise<number>;
}
