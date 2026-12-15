import type { AuthClaims } from "@office/shared";
import type { Row, TransactionSql } from "postgres";
import { UnauthorizedError } from "../auth/verify.js";
import {
  LIVE_SESSION_DRAFT_TTL_MS,
  type AdmitResult,
  type AppendFinalInput,
  type LiveEndLookup,
  type LiveSessionInfo,
  type LiveTranscriptLimits,
  type LiveTranscriptStore,
} from "../calls/liveTranscript.js";
import { LIVE_DRAIN_TTL_MS, mintLiveSessionId } from "../calls/session.js";
import {
  SESSION_TRANSCRIPT_MAX_CHARS,
  SESSION_TRANSCRIPT_MAX_SEGMENTS,
} from "../calls/sessionTranscript.js";
import type { ScopedCaptionOutcome } from "../calls/transcript.js";
import type { PostgresRepo } from "./postgres.js";

type Tx = TransactionSql;

/**
 * Postgres durable live-transcript store (V2-3B.2). Writes run through
 * `withService` after an explicit membership check (workspace/speaker
 * always from authenticated claims); participant reads run through
 * `withUser`, so the participant-only RLS policies apply on top of the
 * explicit checks. Per-session advisory locks serialize appends:
 * server order, dedupe/conflict decisions and overflow accounting are
 * decided inside one transaction, and the caller acknowledges a final
 * only after that transaction commits.
 */
export class PostgresLiveTranscriptStore implements LiveTranscriptStore {
  private readonly limits: LiveTranscriptLimits;

  constructor(
    private readonly repo: PostgresRepo,
    limits: Partial<LiveTranscriptLimits> = {},
  ) {
    this.limits = {
      maxSegments: limits.maxSegments ?? SESSION_TRANSCRIPT_MAX_SEGMENTS,
      maxChars: limits.maxChars ?? SESSION_TRANSCRIPT_MAX_CHARS,
    };
  }

  private async requireMember(tx: Tx, claims: AuthClaims): Promise<void> {
    const rows = await tx`
      SELECT 1 FROM memberships
      WHERE workspace_id = ${claims.workspaceId} AND user_id = ${claims.userId}
    `;
    if (rows.length === 0) {
      throw new UnauthorizedError("not a member of this workspace");
    }
  }

  private infoOf(row: Row): LiveSessionInfo {
    return {
      sessionId: String(row["session_id"]),
      workspaceId: String(row["workspace_id"]),
      zoneId: String(row["zone_id"]),
      state: row["state"] as LiveSessionInfo["state"],
      segmentCount: Number(row["segment_count"] ?? 0),
      overflowCount: Number(row["overflow_count"] ?? 0),
      gapCount: Number(row["gap_count"] ?? 0),
      incomplete:
        row["incomplete"] === true ||
        Number(row["overflow_count"] ?? 0) > 0 ||
        Number(row["gap_count"] ?? 0) > 0,
      lastActivityAt: Number(row["last_activity_at"] ?? 0),
      meetingId:
        row["meeting_id"] === null || row["meeting_id"] === undefined
          ? null
          : String(row["meeting_id"]),
    };
  }

  /** Expire abandoned drafts in one zone (segments deleted, tombstone kept). Caller holds the zone lock. */
  private async sweepZone(tx: Tx, workspaceId: string, zoneId: string, now: number): Promise<void> {
    const staleActiveBefore = now - LIVE_SESSION_DRAFT_TTL_MS;
    const staleDrainedBefore = now - LIVE_DRAIN_TTL_MS;
    const stale = await tx`
      SELECT session_id FROM meeting_sessions
      WHERE workspace_id = ${workspaceId} AND zone_id = ${zoneId}
        AND (
          (state = 'active' AND last_activity_at < ${staleActiveBefore})
          OR (state = 'drained' AND drained_at IS NOT NULL AND drained_at < ${staleDrainedBefore})
        )
      FOR UPDATE
    `;
    for (const row of stale) {
      const sessionId = String(row["session_id"]);
      await tx`
        DELETE FROM meeting_transcript_segments
        WHERE workspace_id = ${workspaceId} AND session_id = ${sessionId}
      `;
      await tx`
        UPDATE meeting_sessions
        SET state = 'expired', segment_count = 0, gap_count = 0, incomplete = FALSE
        WHERE workspace_id = ${workspaceId} AND session_id = ${sessionId}
      `;
    }
  }

  private async bindParticipant(
    tx: Tx,
    claims: AuthClaims,
    sessionId: string,
    now: number,
    trackId?: string,
  ): Promise<void> {
    await tx`
      INSERT INTO meeting_session_participants
        (workspace_id, session_id, user_id, display_name, bound_at, last_seen_at)
      VALUES (${claims.workspaceId}, ${sessionId}, ${claims.userId}, ${claims.name}, ${now}, ${now})
      ON CONFLICT (workspace_id, session_id, user_id)
      DO UPDATE SET display_name = EXCLUDED.display_name, last_seen_at = EXCLUDED.last_seen_at
    `;
    if (trackId !== undefined) {
      await tx`
        INSERT INTO meeting_session_tracks
          (workspace_id, session_id, track_id, user_id, bound_at, last_seen_at)
        VALUES (${claims.workspaceId}, ${sessionId}, ${trackId}, ${claims.userId}, ${now}, ${now})
        ON CONFLICT (workspace_id, session_id, track_id)
        DO UPDATE SET user_id = EXCLUDED.user_id, last_seen_at = EXCLUDED.last_seen_at
      `;
    }
  }

  /** Track-only binding (participant history is never created here). */
  private async bindTrackRow(
    tx: Tx,
    claims: AuthClaims,
    sessionId: string,
    trackId: string,
    now: number,
  ): Promise<void> {
    await tx`
      INSERT INTO meeting_session_tracks
        (workspace_id, session_id, track_id, user_id, bound_at, last_seen_at)
      VALUES (${claims.workspaceId}, ${sessionId}, ${trackId}, ${claims.userId}, ${now}, ${now})
      ON CONFLICT (workspace_id, session_id, track_id)
      DO UPDATE SET user_id = EXCLUDED.user_id, last_seen_at = EXCLUDED.last_seen_at
    `;
  }

  private async isParticipantRow(
    tx: Tx,
    claims: AuthClaims,
    sessionId: string,
  ): Promise<boolean> {
    const rows = await tx`
      SELECT 1 FROM meeting_session_participants
      WHERE workspace_id = ${claims.workspaceId} AND session_id = ${sessionId}
        AND user_id = ${claims.userId}
    `;
    return rows.length > 0;
  }

  private async touchSession(tx: Tx, claims: AuthClaims, sessionId: string, now: number): Promise<void> {
    await tx`
      UPDATE meeting_sessions
      SET last_activity_at = ${now}, expires_at = ${now + LIVE_SESSION_DRAFT_TTL_MS}
      WHERE workspace_id = ${claims.workspaceId} AND session_id = ${sessionId}
    `;
  }

  async ensureSession(
    claims: AuthClaims,
    zoneId: string,
    options: { admitParticipant?: boolean } = {},
  ): Promise<LiveSessionInfo> {
    const now = Date.now();
    const bind = options.admitParticipant === true;
    return this.repo.withService(async (tx) => {
      await this.requireMember(tx, claims);
      await tx`SELECT pg_advisory_xact_lock(hashtext(${claims.workspaceId} || ':zone:' || ${zoneId}))`;
      await this.sweepZone(tx, claims.workspaceId, zoneId, now);
      const active = await tx`
        SELECT * FROM meeting_sessions
        WHERE workspace_id = ${claims.workspaceId} AND zone_id = ${zoneId} AND state = 'active'
        ORDER BY started_at DESC LIMIT 1 FOR UPDATE
      `;
      if (active[0]) {
        const info = this.infoOf(active[0]);
        // Movement-only resolution never binds or touches activity;
        // only the explicit token path (admitParticipant) does.
        if (bind) {
          await this.bindParticipant(tx, claims, info.sessionId, now);
          await this.touchSession(tx, claims, info.sessionId, now);
          return { ...info, lastActivityAt: now };
        }
        return info;
      }
      // Reopen this caller's drained session inside the drain window
      // (restart/return path): never another participant's session.
      const drained = await tx`
        SELECT s.* FROM meeting_sessions s
        WHERE s.workspace_id = ${claims.workspaceId} AND s.zone_id = ${zoneId}
          AND s.state = 'drained' AND s.drained_at IS NOT NULL
          AND s.drained_at >= ${now - LIVE_DRAIN_TTL_MS}
          AND EXISTS (
            SELECT 1 FROM meeting_session_participants p
            WHERE p.workspace_id = s.workspace_id AND p.session_id = s.session_id
              AND p.user_id = ${claims.userId}
          )
        ORDER BY s.drained_at DESC LIMIT 1 FOR UPDATE
      `;
      if (drained[0]) {
        const reopened = await tx`
          UPDATE meeting_sessions
          SET state = 'active', drained_at = NULL,
              last_activity_at = ${now}, expires_at = ${now + LIVE_SESSION_DRAFT_TTL_MS}
          WHERE workspace_id = ${claims.workspaceId} AND session_id = ${drained[0]["session_id"]}
          RETURNING *
        `;
        const info = this.infoOf(reopened[0]);
        if (bind) await this.bindParticipant(tx, claims, info.sessionId, now);
        return info;
      }
      const sessionId = mintLiveSessionId();
      const inserted = await tx`
        INSERT INTO meeting_sessions
          (workspace_id, session_id, zone_id, state, started_at, last_activity_at, drained_at,
           closed_at, expires_at, meeting_id, incomplete, segment_count, overflow_count, gap_count)
        VALUES (${claims.workspaceId}, ${sessionId}, ${zoneId}, 'active', ${now}, ${now}, NULL,
          NULL, ${now + LIVE_SESSION_DRAFT_TTL_MS}, NULL, FALSE, 0, 0, 0)
        RETURNING *
      `;
      if (bind) await this.bindParticipant(tx, claims, sessionId, now);
      return this.infoOf(inserted[0]);
    });
  }

  async admit(
    claims: AuthClaims,
    input: { zoneId: string; sessionId: string; connectionId: string },
  ): Promise<AdmitResult> {
    const now = Date.now();
    return this.repo.withService(async (tx) => {
      await this.requireMember(tx, claims);
      await tx`SELECT pg_advisory_xact_lock(hashtext(${claims.workspaceId} || ':' || ${input.sessionId}))`;
      const rows = await tx`
        SELECT * FROM meeting_sessions
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${input.sessionId}
        FOR UPDATE
      `;
      const session = rows[0];
      if (!session) return { ok: false, reason: "unknown_session" };
      if (String(session["zone_id"]) !== input.zoneId) return { ok: false, reason: "zone_mismatch" };
      let state = String(session["state"]);
      if (state === "drained") {
        // Genuine participants may reopen their drained session by
        // explicitly admitting again; strangers may not.
        const participant = await tx`
          SELECT 1 FROM meeting_session_participants
          WHERE workspace_id = ${claims.workspaceId} AND session_id = ${input.sessionId}
            AND user_id = ${claims.userId}
        `;
        if (participant.length === 0) return { ok: false, reason: "session_not_active" };
        const drainedAt = Number(session["drained_at"] ?? 0);
        if (drainedAt < now - LIVE_DRAIN_TTL_MS) return { ok: false, reason: "session_expired" };
        await tx`
          UPDATE meeting_sessions
          SET state = 'active', drained_at = NULL, last_activity_at = ${now},
              expires_at = ${now + LIVE_SESSION_DRAFT_TTL_MS}
          WHERE workspace_id = ${claims.workspaceId} AND session_id = ${input.sessionId}
        `;
        state = "active";
      }
      if (state !== "active") return { ok: false, reason: "session_not_active" };
      await this.bindParticipant(tx, claims, input.sessionId, now);
      await tx`
        INSERT INTO meeting_session_admissions
          (workspace_id, session_id, user_id, connection_id, zone_id, admitted_at, revoked_at)
        VALUES (${claims.workspaceId}, ${input.sessionId}, ${claims.userId}, ${input.connectionId}, ${input.zoneId}, ${now}, NULL)
        ON CONFLICT (workspace_id, session_id, connection_id) DO UPDATE SET
          user_id = EXCLUDED.user_id, zone_id = EXCLUDED.zone_id,
          admitted_at = EXCLUDED.admitted_at, revoked_at = NULL
      `;
      await this.touchSession(tx, claims, input.sessionId, now);
      const info = this.infoOf({ ...session, state: "active", last_activity_at: now });
      return { ok: true, info };
    });
  }

  async revokeAdmission(
    claims: AuthClaims,
    input: { zoneId: string; sessionId: string; connectionId: string },
  ): Promise<void> {
    await this.repo.withService(async (tx) => {
      await tx`
        UPDATE meeting_session_admissions SET revoked_at = ${Date.now()}
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${input.sessionId}
          AND connection_id = ${input.connectionId} AND user_id = ${claims.userId}
          AND zone_id = ${input.zoneId} AND revoked_at IS NULL
      `;
    });
  }

  async revokeAdmissionsForConnection(
    workspaceId: string,
    userId: string,
    connectionId: string,
  ): Promise<void> {
    await this.repo.withService(async (tx) => {
      await tx`
        UPDATE meeting_session_admissions SET revoked_at = ${Date.now()}
        WHERE workspace_id = ${workspaceId} AND connection_id = ${connectionId}
          AND user_id = ${userId} AND revoked_at IS NULL
      `;
    });
  }

  async revokeSessionAdmissions(workspaceId: string, sessionId: string): Promise<void> {
    await this.repo.withService(async (tx) => {
      await tx`
        UPDATE meeting_session_admissions SET revoked_at = ${Date.now()}
        WHERE workspace_id = ${workspaceId} AND session_id = ${sessionId} AND revoked_at IS NULL
      `;
    });
  }

  async isAdmitted(
    claims: AuthClaims,
    input: { zoneId: string; sessionId: string; connectionId: string },
  ): Promise<boolean> {
    try {
      return await this.repo.withService(async (tx) => {
        await this.requireMember(tx, claims);
        const rows = await tx`
          SELECT 1 FROM meeting_session_admissions
          WHERE workspace_id = ${claims.workspaceId} AND session_id = ${input.sessionId}
            AND user_id = ${claims.userId} AND connection_id = ${input.connectionId}
            AND zone_id = ${input.zoneId} AND revoked_at IS NULL
        `;
        return rows.length > 0;
      });
    } catch {
      return false;
    }
  }

  async resolveActiveSession(claims: AuthClaims, zoneId: string): Promise<LiveSessionInfo | null> {
    const now = Date.now();
    return this.repo.withService(async (tx) => {
      await this.requireMember(tx, claims);
      await tx`SELECT pg_advisory_xact_lock(hashtext(${claims.workspaceId} || ':zone:' || ${zoneId}))`;
      await this.sweepZone(tx, claims.workspaceId, zoneId, now);
      const rows = await tx`
        SELECT * FROM meeting_sessions
        WHERE workspace_id = ${claims.workspaceId} AND zone_id = ${zoneId} AND state = 'active'
        ORDER BY started_at DESC LIMIT 1
      `;
      return rows[0] ? this.infoOf(rows[0]) : null;
    });
  }

  async drainSession(claims: AuthClaims, zoneId: string, sessionId: string): Promise<boolean> {
    return this.repo.withService(async (tx) => {
      await this.requireMember(tx, claims);
      const rows = await tx`
        UPDATE meeting_sessions SET state = 'drained', drained_at = ${Date.now()}
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${sessionId}
          AND zone_id = ${zoneId} AND state = 'active'
        RETURNING session_id
      `;
      return rows.length > 0;
    });
  }

  private rejected(reason: string): ScopedCaptionOutcome {
    return { accepted: false, status: "rejected", reason };
  }

  private conflict(reason: string): ScopedCaptionOutcome {
    return { accepted: false, status: "conflict", reason };
  }

  async appendFinal(claims: AuthClaims, input: AppendFinalInput, serverTs: number): Promise<ScopedCaptionOutcome> {
    return this.repo.withService(async (tx) => {
      await this.requireMember(tx, claims);
      await tx`SELECT pg_advisory_xact_lock(hashtext(${claims.workspaceId} || ':' || ${input.sessionId}))`;
      const now = serverTs;
      const sessionRows = await tx`
        SELECT * FROM meeting_sessions
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${input.sessionId}
        FOR UPDATE
      `;
      const session = sessionRows[0];
      if (!session) return this.rejected("unknown_session");
      if (String(session["zone_id"]) !== input.zoneId) return this.rejected("zone_mismatch");
      if (session["state"] !== "active") return this.rejected("session_not_active");
      if (Number(session["last_activity_at"] ?? 0) < now - LIVE_SESSION_DRAFT_TTL_MS) {
        await tx`
          DELETE FROM meeting_transcript_segments
          WHERE workspace_id = ${claims.workspaceId} AND session_id = ${input.sessionId}
        `;
        await tx`
          UPDATE meeting_sessions SET state = 'expired', segment_count = 0, gap_count = 0, incomplete = FALSE
          WHERE workspace_id = ${claims.workspaceId} AND session_id = ${input.sessionId}
        `;
        return this.rejected("session_expired");
      }
      // Explicit admission binds participant history (token endpoint or
      // call_admit); knowing the session id or sending a first caption
      // never creates it. Unadmitted senders store nothing.
      if (!(await this.isParticipantRow(tx, claims, input.sessionId))) {
        return this.rejected("not_participant");
      }
      // Track ownership: bound to exactly one authenticated user.
      const trackRows = await tx`
        SELECT user_id FROM meeting_session_tracks
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${input.sessionId}
          AND track_id = ${input.trackId}
      `;
      if (trackRows[0] && String(trackRows[0]["user_id"]) !== claims.userId) {
        return this.conflict("track_conflict");
      }
      // Segment identity: exact retry duplicates, differing reuse conflicts.
      const existing = await tx`
        SELECT * FROM meeting_transcript_segments
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${input.sessionId}
          AND segment_id = ${input.segmentId}
      `;
      if (existing[0]) {
        const row = existing[0];
        const same =
          String(row["user_id"]) === claims.userId &&
          String(row["track_id"]) === input.trackId &&
          Number(row["client_seq"]) === input.clientSeq &&
          String(row["text"]) === input.text;
        if (!same) return this.conflict("segment_conflict");
        return {
          accepted: true,
          status: "duplicate",
          serverSeq: Number(row["server_seq"]),
          incomplete: Number(session["overflow_count"] ?? 0) > 0 || Number(session["gap_count"] ?? 0) > 0,
        };
      }
      const seqHolder = await tx`
        SELECT segment_id FROM meeting_transcript_segments
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${input.sessionId}
          AND track_id = ${input.trackId} AND client_seq = ${input.clientSeq}
      `;
      if (seqHolder[0]) return this.conflict("sequence_conflict");

      await this.bindTrackRow(tx, claims, input.sessionId, input.trackId, now);

      const segmentCount = Number(session["segment_count"] ?? 0);
      const overflowCount = Number(session["overflow_count"] ?? 0);
      const line = `${claims.name}: ${input.text}`;
      const stats = await tx`
        SELECT COALESCE(SUM(LENGTH(display_name) + 2 + LENGTH(text)), 0) AS chars,
               COALESCE(MAX(server_seq), 0) AS max_server_seq,
               COALESCE(MAX(client_seq), 0) AS max_client_seq
        FROM meeting_transcript_segments
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${input.sessionId}
          AND track_id = ${input.trackId}
      `;
      const allStats = await tx`
        SELECT COALESCE(SUM(LENGTH(display_name) + 2 + LENGTH(text)), 0) AS chars,
               COALESCE(MAX(server_seq), 0) AS max_server_seq
        FROM meeting_transcript_segments
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${input.sessionId}
      `;
      const assembledChars = Number(allStats[0]?.["chars"] ?? 0) + (segmentCount > 0 ? 1 : 0);
      const overflow =
        overflowCount > 0 ||
        segmentCount + 1 > this.limits.maxSegments ||
        assembledChars + line.length > this.limits.maxChars;
      if (overflow) {
        const nextOverflow = overflowCount + 1;
        await tx`
          UPDATE meeting_sessions
          SET overflow_count = ${nextOverflow}, incomplete = TRUE,
              last_activity_at = ${now}, expires_at = ${now + LIVE_SESSION_DRAFT_TTL_MS}
          WHERE workspace_id = ${claims.workspaceId} AND session_id = ${input.sessionId}
        `;
        return {
          accepted: false,
          status: "overflow",
          incomplete: true,
          keptSegments: segmentCount,
          overflowSegments: nextOverflow,
        };
      }
      const maxClientSeq = Number(stats[0]?.["max_client_seq"] ?? 0);
      const gapBefore = input.clientSeq > maxClientSeq + 1;
      const serverSeq = Number(allStats[0]?.["max_server_seq"] ?? 0) + 1;
      await tx`
        INSERT INTO meeting_transcript_segments
          (workspace_id, session_id, segment_id, track_id, user_id, display_name,
           client_seq, server_seq, text, client_ts, server_ts, start_ms, end_ms, gap_before)
        VALUES (${claims.workspaceId}, ${input.sessionId}, ${input.segmentId}, ${input.trackId},
          ${claims.userId}, ${claims.name}, ${input.clientSeq}, ${serverSeq}, ${input.text},
          ${input.clientTs}, ${serverTs}, ${input.startMs ?? null}, ${input.endMs ?? null}, ${gapBefore})
      `;
      // Recompute gaps across tracks (a late fill clears its gap).
      const allSeqRows = await tx`
        SELECT track_id, client_seq FROM meeting_transcript_segments
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${input.sessionId}
      `;
      const byTrack = new Map<string, Set<number>>();
      for (const r of allSeqRows) {
        const t = String(r["track_id"]);
        const set = byTrack.get(t) ?? new Set<number>();
        set.add(Number(r["client_seq"]));
        byTrack.set(t, set);
      }
      let gapCount = 0;
      for (const set of byTrack.values()) {
        gapCount += Math.max(...set) - set.size;
      }
      const incomplete = overflowCount > 0 || gapCount > 0;
      await tx`
        UPDATE meeting_sessions
        SET segment_count = ${segmentCount + 1}, gap_count = ${gapCount}, incomplete = ${incomplete},
            last_activity_at = ${now}, expires_at = ${now + LIVE_SESSION_DRAFT_TTL_MS}
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${input.sessionId}
      `;
      return { accepted: true, status: "stored", serverSeq, gap: gapBefore, incomplete };
    });
  }

  async bindTrack(
    claims: AuthClaims,
    input: { zoneId: string; sessionId: string; trackId: string },
    serverTs: number,
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    return this.repo.withService(async (tx) => {
      await this.requireMember(tx, claims);
      await tx`SELECT pg_advisory_xact_lock(hashtext(${claims.workspaceId} || ':' || ${input.sessionId}))`;
      const rows = await tx`
        SELECT * FROM meeting_sessions
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${input.sessionId}
        FOR UPDATE
      `;
      const session = rows[0];
      if (!session) return { ok: false, reason: "unknown_session" };
      if (String(session["zone_id"]) !== input.zoneId) return { ok: false, reason: "zone_mismatch" };
      if (session["state"] !== "active") return { ok: false, reason: "session_not_active" };
      if (!(await this.isParticipantRow(tx, claims, input.sessionId))) {
        return { ok: false, reason: "not_participant" };
      }
      const trackRows = await tx`
        SELECT user_id FROM meeting_session_tracks
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${input.sessionId}
          AND track_id = ${input.trackId}
      `;
      if (trackRows[0] && String(trackRows[0]["user_id"]) !== claims.userId) {
        return { ok: false, reason: "track_conflict" };
      }
      await this.bindTrackRow(tx, claims, input.sessionId, input.trackId, serverTs);
      await this.touchSession(tx, claims, input.sessionId, serverTs);
      return { ok: true };
    });
  }

  async viewForEnd(claims: AuthClaims, zoneId: string, sessionId: string): Promise<LiveEndLookup> {
    const visible = await this.repo.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM meeting_sessions
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${sessionId} AND zone_id = ${zoneId}
      `;
      if (!rows[0]) return null;
      const segments = await tx`
        SELECT display_name, text FROM meeting_transcript_segments
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${sessionId}
        ORDER BY server_seq
      `;
      return { session: rows[0], segments };
    });
    if (!visible) {
      const exists = await this.repo.withService(async (tx) => {
        await this.requireMember(tx, claims).catch(() => undefined);
        const rows = await tx`
          SELECT 1 FROM meeting_sessions
          WHERE workspace_id = ${claims.workspaceId} AND session_id = ${sessionId}
        `;
        return rows.length > 0;
      });
      return exists ? { kind: "forbidden" } : { kind: "unknown" };
    }
    const info = this.infoOf(visible.session);
    const participantUserIds = await this.repo.withService(async (tx) => {
      const rows = await tx`
        SELECT user_id FROM meeting_session_participants
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${sessionId}
        ORDER BY user_id
      `;
      return rows.map((r) => String(r["user_id"]));
    });
    return {
      kind: "ok",
      view: {
        transcript: visible.segments
          .map((r) => `${String(r["display_name"])}: ${String(r["text"])}`)
          .join("\n"),
        incomplete: info.incomplete,
        segmentCount: visible.segments.length,
        overflowCount: info.overflowCount,
        gapCount: info.gapCount,
        participantUserIds,
        state: info.state,
      },
    };
  }

  async closeSession(claims: AuthClaims, zoneId: string, sessionId: string, meetingId: string): Promise<boolean> {
    return this.repo.withService(async (tx) => {
      await this.requireMember(tx, claims);
      await tx`SELECT pg_advisory_xact_lock(hashtext(${claims.workspaceId} || ':' || ${sessionId}))`;
      const rows = await tx`
        SELECT * FROM meeting_sessions
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${sessionId}
        FOR UPDATE
      `;
      const session = rows[0];
      if (!session || String(session["zone_id"]) !== zoneId) return false;
      const participant = await tx`
        SELECT 1 FROM meeting_session_participants
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${sessionId}
          AND user_id = ${claims.userId}
      `;
      if (participant.length === 0) return false;
      if (session["state"] === "closed") {
        return (
          session["meeting_id"] !== null &&
          session["meeting_id"] !== undefined &&
          String(session["meeting_id"]) === meetingId
        );
      }
      if (session["state"] === "expired") return false;
      const now = Date.now();
      await tx`
        UPDATE meeting_sessions
        SET state = 'closed', closed_at = ${now}, meeting_id = ${meetingId},
            last_activity_at = ${now}
        WHERE workspace_id = ${claims.workspaceId} AND session_id = ${sessionId}
      `;
      return true;
    });
  }

  async sweepExpired(workspaceId?: string): Promise<number> {
    const now = Date.now();
    return this.repo.withService(async (tx) => {
      const staleActiveBefore = now - LIVE_SESSION_DRAFT_TTL_MS;
      const staleDrainedBefore = now - LIVE_DRAIN_TTL_MS;
      const stale = workspaceId === undefined
        ? await tx`
            SELECT workspace_id, session_id, zone_id FROM meeting_sessions
            WHERE (state = 'active' AND last_activity_at < ${staleActiveBefore})
               OR (state = 'drained' AND drained_at IS NOT NULL AND drained_at < ${staleDrainedBefore})
            FOR UPDATE
          `
        : await tx`
            SELECT workspace_id, session_id, zone_id FROM meeting_sessions
            WHERE workspace_id = ${workspaceId}
              AND ((state = 'active' AND last_activity_at < ${staleActiveBefore})
                OR (state = 'drained' AND drained_at IS NOT NULL AND drained_at < ${staleDrainedBefore}))
            FOR UPDATE
          `;
      for (const row of stale) {
        await tx`
          DELETE FROM meeting_transcript_segments
          WHERE workspace_id = ${row["workspace_id"]} AND session_id = ${row["session_id"]}
        `;
        await tx`
          UPDATE meeting_sessions
          SET state = 'expired', segment_count = 0, gap_count = 0, incomplete = FALSE
          WHERE workspace_id = ${row["workspace_id"]} AND session_id = ${row["session_id"]}
        `;
      }
      return stale.length;
    });
  }
}

export function createPostgresLiveTranscriptStore(
  repo: PostgresRepo,
  limits: Partial<LiveTranscriptLimits> = {},
): PostgresLiveTranscriptStore {
  return new PostgresLiveTranscriptStore(repo, limits);
}
