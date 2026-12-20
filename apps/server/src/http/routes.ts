import { randomUUID } from "node:crypto";
import { Router, type Application, type NextFunction, type Request, type Response } from "express";
import {
  Account,
  AccountStatus,
  AskRequest,
  CreateAccountRequest,
  CreateProjectRequest,
  AskResult,
  AskV2Request,
  AskV2Response,
  CallTokenRequest,
  FIXTURE_TRANSCRIPTS,
  Meeting,
  MeetingCreate,
  MeetingProcessResult,
  MyDay,
  OfficeRecords,
  OkResult,
  Project,
  ProjectStatus,
  ProposedChangeList,
  ProposedChangeQuery,
  RecordId,
  ROOM_RECORDS,
  type AuthClaims,
  type ChangeType,
  type ProposedChange,
  type RecordKind,
} from "@office/shared";
import { askQuestion } from "../ask/pipeline.js";
import { askV2Question } from "../ask/v2/pipeline.js";
import { UnauthorizedError } from "../auth/verify.js";
import {
  CallForbiddenError,
  CallsOffError,
  callsEnabled,
  issueCallToken,
  liveCallSessionId,
} from "../calls/tokens.js";
import { isLiveSessionKey, roomCallSessions, type CallSessionRoom } from "../calls/session.js";
import type { LiveEndLookup } from "../calls/liveTranscript.js";
import type { CallEndAttemptOutcome } from "../calls/endAttempt.js";
import { NO_SPEECH_NOTICE } from "../calls/transcript.js";
import { getRoom } from "../room/rooms.js";
import type { Deps } from "../deps.js";
import { mountBoardRoutes } from "../board/routes.js";
import { mountBookingRoutes } from "../bookings/routes.js";
import { mountNoteRoutes } from "../notes/routes.js";
import { mountReceiptRoutes } from "../receipts/routes.js";
import {
  ApprovalBlockedError,
  DuplicateNameError,
  NotFoundError,
  NotPendingError,
  StaleConflictError,
  type Repo,
} from "../db/repo.js";
import type { MeetingContext } from "../llm/types.js";
import { FixtureLlm } from "../llm/fixture.js";
import { processMeeting } from "../meetings/pipeline.js";
import type { RecordsSnapshot } from "../meetings/map.js";
import type { EntityLink } from "../memory/documents.js";
import { accountStatus } from "../status/accountStatus.js";
import { myDay } from "../status/myDay.js";
import { projectStatus } from "../status/projectStatus.js";
import { UserRateLimiter } from "./rateLimit.js";
import { registerAccountRoutes } from "../accounts/routes.js";

export interface Health {
  ok: true;
  version: string;
  authMode: string;
  llm: string;
  calls: "on" | "off";
}

/** Extracts the scripted demo transcripts (POST /meetings with `fixture`), whatever model is configured. */
const SCRIPTED_MEETING_LLM = new FixtureLlm();

/**
 * The session-only end marker: a zero-width space a live end posts when
 * the ending participant captured no local finals. Mirrors
 * `SESSION_ONLY_TRANSCRIPT` in web `calls/captions/endMeeting.ts` (the
 * shared contract is locked, so the string is quoted on both sides,
 * like `NO_SPEECH_NOTICE`). Validated by `MeetingCreateTranscript`
 * (JS `trim()` does not remove U+200B) and supplanted or rejected here —
 * never persisted as a transcript.
 */
const SESSION_ONLY_TRANSCRIPT = "\u200b";

/**
 * Live-recovery rejection (Phase 4A.3 follow-up): a post carrying a
 * newly minted live key (`live:` prefix, see `calls/session.ts`) whose
 * session this server no longer knows — server restart, snapshot
 * expiry/eviction, a post addressed to the wrong room, or a known
 * session with no authoritative finals buffered — must not create a
 * meeting or trigger inference from the client's possibly partial
 * copy. It answers 409 with this code/message; the client preserves
 * the recoverable text for explicit review (paste-and-submit) instead
 * of the save happening silently. The code and message are quoted in
 * web `calls/captions/endMeeting.ts` (the shared contract is locked),
 * like `NO_SPEECH_NOTICE`. Nothing about the transcript or key is
 * logged here. A key that already committed replays the original
 * result before this check (below), so retries keep working.
 */
export const LIVE_SESSION_EXPIRED_CODE = "live_session_expired";
export const LIVE_SESSION_RECOVERY_NOTICE =
  "This live meeting was not saved because its session expired or is no longer available. " +
  "Review the preserved transcript and submit it explicitly if it is complete.";

/** A live end whose authoritative session/finals are gone: recoverable, never saved. */
export class LiveSessionExpiredError extends Error {
  constructor() {
    super(LIVE_SESSION_RECOVERY_NOTICE);
    this.name = "LiveSessionExpiredError";
  }
}

/**
 * Distinct incomplete-capture rejection (V2-3B.2): the named session is
 * known and the caller is a participant, but its capture is provably
 * incomplete (size overflow and/or per-track sequence gaps). Carries
 * safe counts only — never transcript text. No meeting is created and
 * no inference runs; the client preserves its copy for explicit review.
 */
export const LIVE_TRANSCRIPT_INCOMPLETE_CODE = "live_transcript_incomplete";
export const LIVE_TRANSCRIPT_INCOMPLETE_NOTICE =
  "This live meeting was not saved because its capture is incomplete. " +
  "Review the preserved transcript and submit it explicitly if it is complete.";

export class LiveTranscriptIncompleteError extends Error {
  readonly keptSegments: number;
  readonly overflowSegments: number;
  readonly gapSegments: number;
  /** Finals participants reported unconfirmed at end time (V2-3B.3 completion). */
  readonly unresolvedPending: number;

  constructor(counts: {
    keptSegments: number;
    overflowSegments: number;
    gapSegments: number;
    unresolvedPending?: number;
  }) {
    const unresolvedPending = counts.unresolvedPending ?? 0;
    super(
      `${LIVE_TRANSCRIPT_INCOMPLETE_NOTICE} ` +
        `(kept ${counts.keptSegments} segments, ${counts.overflowSegments} refused for size, ` +
        `${counts.gapSegments} missing sequence gaps` +
        `${unresolvedPending > 0 ? `, ${unresolvedPending} finals unconfirmed by participants` : ""}).`,
    );
    this.name = "LiveTranscriptIncompleteError";
    this.keptSegments = counts.keptSegments;
    this.overflowSegments = counts.overflowSegments;
    this.gapSegments = counts.gapSegments;
    this.unresolvedPending = unresolvedPending;
  }
}

/** The caller is not a bound participant of the named live session. */
export const LIVE_SESSION_FORBIDDEN_CODE = "live_session_forbidden";

export class LiveSessionForbiddenError extends Error {
  constructor() {
    super("You are not a participant of this live meeting session.");
    this.name = "LiveSessionForbiddenError";
  }
}

export interface HttpRoutesOptions {
  /** Per-user limiter; tests inject a small one, production uses the default. */
  limiter?: UserRateLimiter;
  /**
   * Bounded drain for a live end (V2-3B.3): before the authoritative
   * snapshot is taken, the session view is polled until its segment /
   * overflow / gap counts are unchanged for `stablePolls` consecutive
   * polls or `maxMs` elapses. Tests shorten these; production defaults
   * are the exported constants below.
   */
  liveEndDrain?: { pollMs?: number; maxMs?: number; stablePolls?: number };
  /** Max time a duplicate live end waits for the in-flight winner (ms). */
  liveEndSlotWaitMs?: number;
  /**
   * Bound on collecting participant end confirmations (V2-3B.3
   * completion; clients flush within their own 2s bound, so this
   * leaves network margin). Tests shorten it.
   */
  liveEndConfirmWaitMs?: number;
}

/** Default live-end drain poll interval (V2-3B.3). */
export const LIVE_END_DRAIN_POLL_MS = 100;
/** Default live-end drain bound: never wait longer than this for finals. */
export const LIVE_END_DRAIN_MAX_MS = 2000;
/** Consecutive unchanged polls that prove the finals have settled. */
export const LIVE_END_DRAIN_STABLE_POLLS = 2;
/** Default bound on waiting for a concurrent duplicate live end. */
export const LIVE_END_SLOT_WAIT_MS = 60_000;
/** Default bound on waiting for participant end confirmations. */
export const LIVE_END_CONFIRM_WAIT_MS = 5000;

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A 400: the body, params or query failed their shared Zod schema. */
export class BadRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BadRequestError";
  }
}

type AuthedRequest = Request & { claims: AuthClaims };

function bearer(req: Request): string | undefined {
  const header = req.header("authorization");
  if (!header) {
    return undefined;
  }
  const [scheme, token] = header.split(" ", 2);
  if (scheme?.toLowerCase() !== "bearer" || !token) {
    return undefined;
  }
  return token;
}

function claimsOf(req: Request): AuthClaims {
  return (req as AuthedRequest).claims;
}

function sendError(res: Response, error: unknown): void {
  if (error instanceof UnauthorizedError) {
    res.status(401).json({ error: "unauthorized", message: error.message });
    return;
  }
  if (error instanceof BadRequestError) {
    res.status(400).json({ error: "bad_request", message: error.message });
    return;
  }
  if (error instanceof NotFoundError) {
    res.status(404).json({ error: "not_found", message: error.message });
    return;
  }
  if (error instanceof NotPendingError) {
    res.status(409).json({ error: "conflict", message: error.message });
    return;
  }
  if (error instanceof DuplicateNameError) {
    res.status(409).json({ error: "duplicate_name", message: error.message });
    return;
  }
  if (error instanceof StaleConflictError) {
    res.status(409).json({
      error: "stale_conflict",
      message: error.message,
      currentRevision: error.currentRevision,
      expectedRevision: error.expectedRevision,
    });
    return;
  }
  if (error instanceof ApprovalBlockedError) {
    res.status(409).json({
      error: "approval_blocked",
      message: error.message,
      blockers: error.blockers,
    });
    return;
  }
  if (error instanceof LiveSessionExpiredError) {
    res.status(409).json({ error: LIVE_SESSION_EXPIRED_CODE, message: error.message });
    return;
  }
  if (error instanceof LiveTranscriptIncompleteError) {
    res.status(409).json({
      error: LIVE_TRANSCRIPT_INCOMPLETE_CODE,
      message: error.message,
      keptSegments: error.keptSegments,
      overflowSegments: error.overflowSegments,
      gapSegments: error.gapSegments,
    });
    return;
  }
  if (error instanceof LiveSessionForbiddenError) {
    res.status(403).json({ error: LIVE_SESSION_FORBIDDEN_CODE, message: error.message });
    return;
  }
  if (error instanceof CallsOffError) {
    res.status(503).json({ error: "calls_off", message: error.message });
    return;
  }
  if (error instanceof CallForbiddenError) {
    res.status(403).json({ error: "forbidden", message: error.message });
    return;
  }
  res.status(500).json({ error: "internal", message: "internal error" });
}

async function handle(req: Request, res: Response, run: () => Promise<unknown>): Promise<void> {
  try {
    res.json(await run());
  } catch (error) {
    if (!(error instanceof UnauthorizedError) && !(error instanceof BadRequestError) &&
      !(error instanceof NotFoundError) && !(error instanceof NotPendingError) &&
      !(error instanceof DuplicateNameError) &&
      !(error instanceof StaleConflictError) && !(error instanceof ApprovalBlockedError) &&
      !(error instanceof LiveSessionExpiredError) &&
      !(error instanceof LiveTranscriptIncompleteError) &&
      !(error instanceof LiveSessionForbiddenError) &&
      !(error instanceof CallsOffError) && !(error instanceof CallForbiddenError)) {
      console.error(
        `[http] ${req.method} ${req.path} failed: ${error instanceof Error ? error.message : "unknown error"}`,
      );
    }
    sendError(res, error);
  }
}

/** The server has no zod dependency, so issues are flattened by hand. */
function issuesText(issues: { path: readonly unknown[]; message: string }[]): string {
  return issues
    .map(
      (issue) =>
        `${issue.path.map((segment) => String(segment)).join(".") || "<root>"}: ${issue.message}`,
    )
    .join("; ")
    .slice(0, 500);
}

function parseId(value: string): string {
  const parsed = RecordId.safeParse(value);
  if (!parsed.success) {
    throw new BadRequestError(`bad id: ${issuesText(parsed.error.issues)}`);
  }
  return parsed.data;
}

function firstQuery(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value) && typeof value[0] === "string") {
    return value[0];
  }
  return undefined;
}

/** Lane prefixes served by the P6 router; only these pay its auth+limit middleware. */
const P6_PREFIXES = ["/bookings", "/notes", "/board", "/receipts"];

/** Which queries refetch after one change of this type is approved. */
function kindsForChange(type: ChangeType): RecordKind[] {
  if (type === "milestone_date") {
    return ["milestones", "proposed_changes"];
  }
  if (type === "commitment_update" || type === "commitment_create") {
    return ["commitments", "proposed_changes"];
  }
  return ["tasks", "proposed_changes"];
}

async function readSnapshot(repo: Repo, claims: AuthClaims): Promise<RecordsSnapshot> {
  const [accounts, projects, tasks, people] = await Promise.all([
    repo.accounts(claims),
    repo.projects(claims),
    repo.tasks(claims),
    repo.people(claims),
  ]);
  const [milestones, commitments] = await Promise.all([
    Promise.all(projects.map((project) => repo.milestones(claims, project.id))).then((lists) =>
      lists.flat()
    ),
    Promise.all(accounts.map((account) => repo.commitments(claims, account.id))).then((lists) =>
      lists.flat()
    ),
  ]);
  return { accounts, projects, milestones, tasks, commitments, people };
}

/** The meeting's room narrows extraction context through `ROOM_RECORDS`. */
function meetingContext(zoneId: string, snapshot: RecordsSnapshot): MeetingContext {
  const room = ROOM_RECORDS[zoneId];
  if (!room) {
    return { zoneId };
  }
  if (room.kind === "account") {
    return {
      zoneId,
      accountName: snapshot.accounts.find((account) => account.id === room.recordId)?.name,
    };
  }
  const project = snapshot.projects.find((item) => item.id === room.recordId);
  return {
    zoneId,
    projectName: project?.name,
    accountName: snapshot.accounts.find((account) => account.id === project?.accountId)?.name,
  };
}

/**
 * Phase 4 meeting-links repair: the only project evidence a submitted
 * meeting may link through is authorised and unambiguous — a validated
 * room record (`ROOM_RECORDS` naming a project that exists in the
 * caller's authorised snapshot), or the project of an existing record
 * a proposal already targets (milestone/task directly; commitment via
 * its linked milestone/task). A new task's proposed home can be a
 * review-only fallback when there is just one project in the workspace.
 * Transcript text is never fuzzy-matched, an account room never expands
 * to every project on the account, and a booking carries no project id
 * in the shared schema (its zone is already validated against the
 * submitted zone), so unresolved contexts simply stay unlinked. A link
 * scopes retrieval only; it grants no access.
 */
function resolveMeetingProjectLinks(
  claims: AuthClaims,
  meetingId: string,
  zoneId: string,
  snapshot: RecordsSnapshot,
  changes: ProposedChange[],
): EntityLink[] {
  const projects = new Map(snapshot.projects.map((project) => [project.id, project]));
  const byEntity = new Map<string, EntityLink>();
  const add = (projectId: string | null | undefined, source: EntityLink["source"]): void => {
    if (typeof projectId !== "string" || !projects.has(projectId)) {
      return;
    }
    if (byEntity.has(projectId)) {
      return;
    }
    byEntity.set(projectId, {
      workspaceId: claims.workspaceId,
      meetingId,
      entityKind: "project",
      entityId: projectId,
      confidence: "explicit",
      source,
    });
  };
  const room = ROOM_RECORDS[zoneId];
  if (room?.kind === "project") {
    add(room.recordId, "validated-context");
  }
  const projectOfCommitmentLinks = (linkedMilestoneId: unknown, linkedTaskId: unknown): string | null => {
    if (typeof linkedMilestoneId === "string") {
      const milestone = snapshot.milestones.find((item) => item.id === linkedMilestoneId);
      if (milestone) {
        return milestone.projectId;
      }
    }
    if (typeof linkedTaskId === "string") {
      const task = snapshot.tasks.find((item) => item.id === linkedTaskId);
      if (task) {
        return task.projectId;
      }
    }
    return null;
  };
  for (const change of changes) {
    const after = change.after as Record<string, unknown>;
    switch (change.type) {
      case "milestone_date": {
        const milestone = change.targetId
          ? snapshot.milestones.find((item) => item.id === change.targetId)
          : undefined;
        add(milestone?.projectId, "record-link");
        break;
      }
      case "task_update":
      case "task_reassign": {
        const task = change.targetId
          ? snapshot.tasks.find((item) => item.id === change.targetId)
          : undefined;
        add(task?.projectId, "record-link");
        break;
      }
      case "commitment_update": {
        const commitment = change.targetId
          ? snapshot.commitments.find((item) => item.id === change.targetId)
          : undefined;
        add(
          commitment
            ? projectOfCommitmentLinks(commitment.linkedMilestoneId, commitment.linkedTaskId)
            : null,
          "record-link",
        );
        break;
      }
      case "commitment_create": {
        add(projectOfCommitmentLinks(after["linkedMilestoneId"], after["linkedTaskId"]), "record-link");
        break;
      }
    }
  }
  return [...byEntity.values()];
}

/**
 * The HTTP routes (ARCHITECTURE.md section 5). Every endpoint except `/health`
 * needs `Authorization: Bearer <token>` (a Supabase JWT, or `dev:<name>`
 * locally); bodies and responses go through the shared Zod schemas, and the
 * workspace always comes from the verified token, never the client.
 */
export function httpRoutes(app: Application, deps: Deps, options: HttpRoutesOptions = {}): void {
  const limiter = options.limiter ?? new UserRateLimiter();
  registerAccountRoutes(app, deps, limiter);
  const drainPollMs = options.liveEndDrain?.pollMs ?? LIVE_END_DRAIN_POLL_MS;
  const drainMaxMs = options.liveEndDrain?.maxMs ?? LIVE_END_DRAIN_MAX_MS;
  const drainStablePolls = options.liveEndDrain?.stablePolls ?? LIVE_END_DRAIN_STABLE_POLLS;
  const slotWaitMs = options.liveEndSlotWaitMs ?? LIVE_END_SLOT_WAIT_MS;
  const confirmWaitMs = options.liveEndConfirmWaitMs ?? LIVE_END_CONFIRM_WAIT_MS;

  /**
   * One in-flight live end per (workspace, session key) (V2-3B.3):
   * concurrent duplicate ends (two participants pressing End together,
   * a retry while the first is still extracting) queue behind the
   * winner instead of each running inference. The waiter re-checks the
   * committed replay once it acquires the slot and returns the winner's
   * original result; if the winner saved nothing (incomplete/empty/
   * failed extraction), the waiter proceeds with its own attempt. The
   * wait is bounded — past it, the request proceeds anyway and the
   * atomic save still single-winners. Sequential retries never reach
   * here (the committed replay returns first).
   */
  const liveEndSlots = new Map<string, Promise<void>>();
  async function acquireLiveEndSlot(key: string): Promise<() => void> {
    const previous = liveEndSlots.get(key) ?? Promise.resolve();
    let releaseMine!: () => void;
    const mine = new Promise<void>((resolve) => {
      releaseMine = resolve;
    });
    const chained = previous.then(() => mine);
    liveEndSlots.set(key, chained);
    await Promise.race([previous, sleepMs(slotWaitMs)]);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      releaseMine();
      if (liveEndSlots.get(key) === chained) liveEndSlots.delete(key);
    };
  }

  app.get("/health", (_req, res) => {
    const health: Health = {
      ok: true,
      version: deps.version,
      authMode: deps.env.AUTH_MODE,
      llm: deps.env.LLM_API_KEY ? deps.env.LLM_PROVIDER : "fixture",
      calls: callsEnabled(deps.env) ? "on" : "off",
    };
    res.json(health);
  });

  const auth = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      (req as AuthedRequest).claims = await deps.auth.verify(bearer(req));
      next();
    } catch (error) {
      sendError(_res, error);
    }
  };

  const limit = (req: Request, res: Response, next: NextFunction): void => {
    const verdict = limiter.check(claimsOf(req).userId);
    if (!verdict.allowed) {
      res.setHeader("Retry-After", String(Math.max(1, Math.ceil(verdict.retryAfterMs / 1000))));
      res.status(429).json({ error: "rate_limited", message: "too many requests" });
      return;
    }
    next();
  };

  app.get("/me/day", auth, limit, (req, res) => {
    void handle(req, res, async () => {
      const claims = claimsOf(req);
      return MyDay.parse(await myDay(deps.repo, claims, claims.userId));
    });
  });

  app.get("/projects/:id/status", auth, limit, (req, res) => {
    void handle(req, res, async () =>
      ProjectStatus.parse(await projectStatus(deps.repo, claimsOf(req), parseId(req.params["id"] ?? "")))
    );
  });

  // User-flow step 3: the customers and projects a team adds itself.
  app.get("/records", auth, limit, (req, res) => {
    void handle(req, res, async () => {
      const claims = claimsOf(req);
      const [accounts, projects] = await Promise.all([deps.repo.accounts(claims), deps.repo.projects(claims)]);
      const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);
      return OfficeRecords.parse({ accounts: accounts.sort(byName), projects: projects.sort(byName) });
    });
  });

  app.post("/accounts", auth, limit, (req, res) => {
    void handle(req, res, async () => {
      const parsed = CreateAccountRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new BadRequestError(`bad customer: ${issuesText(parsed.error.issues)}`);
      }
      const claims = claimsOf(req);
      const account = Account.parse(await deps.repo.createAccount(claims, parsed.data));
      deps.bus.recordsChanged(claims.workspaceId, ["records"]);
      res.status(201);
      return account;
    });
  });

  app.post("/projects", auth, limit, (req, res) => {
    void handle(req, res, async () => {
      const parsed = CreateProjectRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new BadRequestError(`bad project: ${issuesText(parsed.error.issues)}`);
      }
      const claims = claimsOf(req);
      const project = Project.parse(await deps.repo.createProject(claims, parsed.data));
      deps.bus.recordsChanged(claims.workspaceId, ["records"]);
      res.status(201);
      return project;
    });
  });

  app.get("/accounts/:id/status", auth, limit, (req, res) => {
    void handle(req, res, async () =>
      AccountStatus.parse(await accountStatus(deps.repo, claimsOf(req), parseId(req.params["id"] ?? "")))
    );
  });

  app.post("/meetings", auth, limit, (req, res) => {
    void (async () => {
      try {
        const parsed = MeetingCreate.safeParse(req.body);
        if (!parsed.success) {
          throw new BadRequestError(`bad meeting: ${issuesText(parsed.error.issues)}`);
        }
        const body = parsed.data;
        const namedSessionId = "liveEnd" in body ? body.liveEnd.sessionId : undefined;
        const isLiveEnd = namedSessionId !== undefined;
        const legacyKey =
          "transcript" in body || "fixture" in body ? body.idempotencyKey : undefined;
        const submissionKey = namedSessionId ?? legacyKey;
        let transcript =
          "fixture" in body
            ? FIXTURE_TRANSCRIPTS[body.fixture]
            : "transcript" in body
              ? body.transcript
              : "";
        const claims = claimsOf(req);
        // P6-B: a booked meeting stores the booking's agenda with the meeting, and the
        // extraction sees it. No bookingId: exactly the unbooked path as before.
        let agenda: string | undefined;
        let bookingId: string | undefined;
        if (body.bookingId) {
          const booking = deps.bookings ? await deps.bookings.get(claims, body.bookingId) : null;
          if (!booking) {
            throw new BadRequestError(`unknown booking ${body.bookingId}`);
          }
          if (booking.zoneId !== body.zoneId) {
            throw new BadRequestError(`booking ${body.bookingId} is for another room`);
          }
          agenda = booking.agenda;
          bookingId = booking.id;
        }
        // Phase 3 replay: the same client attempt (idempotencyKey) returns
        // the original meeting and its proposals instead of extracting a
        // second, duplicate set. Independent submissions use new keys.
        // A committed key always returns the original result first — for
        // live keys too, and for keys saved before the live prefix
        // existed — so this runs before any live-session check. It is
        // also re-checked on the live-recovery path below, where a
        // concurrent winner may have committed (and closed the session)
        // between this lookup and the session lookup.
        const findReplay = async (): Promise<MeetingProcessResult | undefined> => {
          if (submissionKey === undefined) return undefined;
          const replay = (await deps.repo.meetings(claims)).find(
            (meeting) => meeting.clientRequestId === submissionKey,
          );
          if (replay === undefined) return undefined;
          const existing = await deps.repo.changes(claims, { meetingId: replay.id });
          return MeetingProcessResult.parse({
            meetingId: replay.id,
            proposedChanges: existing,
          });
        };
        const replayed = await findReplay();
        if (replayed !== undefined) {
          res.status(200).json(replayed);
          return;
        }
        // Live-end fix: a transcript post whose idempotency key IS a
        // server-issued call session for this zone is an end-of-meeting
        // save. The server's own finals are complete (late joiners and
        // reconnects hold only partial local finals), so they replace the
        // client's copy instead of letting a stale or partial transcript
        // silently win: the live buffer for the active session, or the
        // immutable closing snapshot for a rotated-out (drained) one
        // whose held post lands after the room was reused. Fixture
        // posts, pastes and ordinary keyed submissions are untouched. A
        // participant with zero local finals posts the session-only
        // sentinel (mirrors web `endMeeting.ts`, the shared contract
        // being locked): it must be supplanted by finals or answered
        // no-speech — never saved as a transcript.
        //
        // Live-recovery fix: a newly minted live key (the `live:`
        // prefix minted by `calls/session.ts`) is a promise that this
        // server holds the authoritative finals. When it no longer
        // knows that session for this room (restart, expiry/eviction,
        // mismatched room) or the known session has no finals buffered,
        // the client's copy may be partial, so the post is rejected
        // recoverable (409 `live_session_expired`) before any snapshot
        // read or inference — no meeting is created and the client
        // preserves its text for explicit review. Legacy unprefixed
        // keys keep the behaviour above exactly (a matching session
        // still substitutes; an unknown one saves as an ordinary keyed
        // submission), preserving pre-fix saved replays and pastes.
        //
        // Shared-transcript fix (V2-3B.2): a known session whose bounded
        // transcript overflowed (`incomplete`, see
        // `calls/sessionTranscript.ts`) is likewise rejected recoverable
        // with the same 409 code, so the existing client recovery
        // preserves the ending participant's text for explicit review.
        // The kept server lines are NOT submitted as a complete meeting
        // and NOT released here: they stay held under their session
        // (immutable once drained) until close, expiry or eviction, and
        // can never attach to another meeting. A committed replay still
        // returns first, as above.
        let liveSessionRoom: CallSessionRoom | null = null;
        let liveSessionId: string | null = null;
        let durableSessionId: string | null = null;
        let liveMeetingSessionId: string | undefined;
        let liveParticipants: string[] | undefined;
        const completeLiveClose = async (savedMeetingId: string): Promise<void> => {
          if (durableSessionId) {
            await deps.liveTranscripts
              ?.closeSession(claims, body.zoneId, durableSessionId, savedMeetingId)
              .catch(() => false);
            await deps.liveTranscripts
              ?.revokeSessionAdmissions(claims.workspaceId, durableSessionId)
              .catch(() => undefined);
            const room = roomCallSessions(getRoom(claims.workspaceId));
            const mirrored = room?.closeCallSession(body.zoneId, durableSessionId) ?? false;
            if (!mirrored) {
              room?.announceCallSession?.(body.zoneId, durableSessionId, "closed");
            }
          } else if (liveSessionRoom && liveSessionId) {
            liveSessionRoom.closeCallSession(body.zoneId, liveSessionId);
          }
        };
        /**
         * Participant confirmation attempt (V2-3B.3 completion): ask
         * every admitted connection to stop capture, flush pending
         * finals, and reply ready/unresolved for THIS attempt.
         * Simultaneous posts join the same attempt (room-side). Null
         * when no room/admitted connection can be asked — the caller
         * then uses the legacy stability drain unchanged.
         */
        const runEndAttempt = async (
          zoneId: string,
          endSessionId: string,
        ): Promise<{ outcome: CallEndAttemptOutcome; hasLegacy: boolean } | null> => {
          const room = roomCallSessions(getRoom(claims.workspaceId));
          const attempt = room?.beginCallEndAttempt?.(zoneId, endSessionId, confirmWaitMs) ?? null;
          // No attempt started = no capable admitted connection (real
          // empty snapshot / last-out / explicitly legacy room): the
          // legacy stability path applies. A STARTED attempt can never
          // fall through on silence — see the gates below.
          if (!attempt) return null;
          try {
            return { outcome: await attempt.outcome, hasLegacy: attempt.hasLegacy };
          } catch {
            // A rejected outcome promise fails CLOSED: every snapshot
            // connection counts missing, never a silent save.
            return {
              outcome: {
                ready: 0,
                unresolved: 0,
                missing: attempt.snapshotSize,
                unresolvedPending: 0,
                responded: true,
              },
              hasLegacy: attempt.hasLegacy,
            };
          }
        };
        const wantsLive =
          namedSessionId !== undefined ||
          ("transcript" in body && legacyKey !== undefined);
        if (wantsLive && deps.liveTranscripts) {
          // Durable path (V2-3B.2): participant-checked view over the
          // committed segments; unknown/forbidden/incomplete/empty are
          // distinct outcomes and none of them creates a meeting.
          const sessionId = namedSessionId ?? legacyKey!;
          const sentinel =
            "transcript" in body && body.transcript === SESSION_ONLY_TRANSCRIPT;
          // Bounded drain (V2-3B.3): the ender has flushed its own
          // pending finals before posting; finals already in flight
          // from any participant (sent, not yet committed) land within
          // moments. Poll the participant-checked view until its counts
          // settle (or the bound elapses), announce `drained` to the
          // zone once so every other participant sees the ending and
          // stops capture, then snapshot. The durable session stays
          // `active` during the wait (announcing drained changes no
          // state), so late finals still commit and are included; the
          // final read below is the authoritative snapshot. A view
          // that changes kind mid-drain (unknown/forbidden) returns at
          // once and follows the existing distinct outcomes.
          const viewSignature = (candidate: LiveEndLookup): string =>
            candidate.kind === "ok"
              ? [
                  candidate.view.segmentCount,
                  candidate.view.overflowCount,
                  candidate.view.gapCount,
                  candidate.view.incomplete ? 1 : 0,
                  candidate.view.transcript.length,
                ].join(":")
              : candidate.kind;
          let lookup = await deps.liveTranscripts.viewForEnd(claims, body.zoneId, sessionId);
          if (lookup.kind === "ok") {
            // Announce the ending once there is something to save (or a
            // provably incomplete capture to refuse): an empty session
            // answers no-speech below and the call must carry on
            // unfenced, so a still-empty view drains silently.
            let announced = false;
            const maybeAnnounce = (view: LiveEndLookup & { kind: "ok" }): void => {
              if (announced) return;
              if (view.view.segmentCount === 0 && !view.view.incomplete) return;
              announced = true;
              roomCallSessions(getRoom(claims.workspaceId))?.announceCallSession?.(
                body.zoneId,
                sessionId,
                "drained",
              );
            };
            maybeAnnounce(lookup);
            // Participant confirmations (V2-3B.3 completion): ask every
            // capable admitted connection to stop + flush + reply. A
            // STARTED attempt binds the outcome fail-closed:
            // unresolved/missing (incl. zero replies, all-stale, or a
            // rejected outcome) ⇒ explicit incomplete, never a partial
            // save; all-ready ⇒ fresh authoritative read below. Only
            // when NO attempt starts (no capable admitted connection —
            // explicitly-legacy room or real empty snapshot/last-out)
            // does the stability drain loop apply.
            const attempt = await runEndAttempt(body.zoneId, sessionId);
            const attemptOutcome = attempt?.outcome ?? null;
            if (
              attemptOutcome &&
              (attemptOutcome.unresolved > 0 || attemptOutcome.missing > 0)
            ) {
              const fresh = await deps.liveTranscripts.viewForEnd(
                claims,
                body.zoneId,
                sessionId,
              );
              const raced = await findReplay();
              if (raced !== undefined) {
                res.status(200).json(raced);
                return;
              }
              throw new LiveTranscriptIncompleteError({
                keptSegments:
                  fresh.kind === "ok" ? fresh.view.segmentCount : lookup.view.segmentCount,
                overflowSegments:
                  fresh.kind === "ok" ? fresh.view.overflowCount : lookup.view.overflowCount,
                gapSegments:
                  fresh.kind === "ok" ? fresh.view.gapCount : lookup.view.gapCount,
                unresolvedPending: attemptOutcome.unresolvedPending,
              });
            }
            if (attempt && !attempt.hasLegacy) {
              // Pure capable room, all ready: acked finals are stored;
              // take the fresh authoritative read (no inference).
              lookup = await deps.liveTranscripts.viewForEnd(claims, body.zoneId, sessionId);
            } else {
            const deadline = Date.now() + drainMaxMs;
            let stable = 0;
            let stabilized = false;
            let signature = viewSignature(lookup);
            while (Date.now() < deadline) {
              await sleepMs(drainPollMs);
              const next = await deps.liveTranscripts.viewForEnd(
                claims,
                body.zoneId,
                sessionId,
              );
              if (next.kind !== "ok") {
                lookup = next;
                break;
              }
              maybeAnnounce(next);
              const nextSignature = viewSignature(next);
              stable = nextSignature === signature ? stable + 1 : 0;
              signature = nextSignature;
              lookup = next;
              if (stable >= drainStablePolls) {
                stabilized = true;
                break;
              }
            }
            // Never settled within the bound (lead correction): an
            // explicit recoverable incomplete outcome — never a
            // partial snapshot silently saved as the complete record.
            // The session stays active; a later retry may stabilise.
            if (!stabilized && lookup.kind === "ok" && lookup.view.segmentCount > 0) {
              const raced = await findReplay();
              if (raced !== undefined) {
                res.status(200).json(raced);
                return;
              }
              throw new LiveTranscriptIncompleteError({
                keptSegments: lookup.view.segmentCount,
                overflowSegments: lookup.view.overflowCount,
                gapSegments: lookup.view.gapCount,
              });
            }
            }
          }
          if (lookup.kind === "forbidden") {
            throw new LiveSessionForbiddenError();
          }
          if (lookup.kind === "unknown") {
            if (sentinel) {
              throw new BadRequestError(NO_SPEECH_NOTICE);
            }
            if (namedSessionId !== undefined || isLiveSessionKey(sessionId)) {
              const raced = await findReplay();
              if (raced !== undefined) {
                res.status(200).json(raced);
                return;
              }
              throw new LiveSessionExpiredError();
            }
            // Legacy unprefixed unknown key: ordinary submission, as before.
          } else {
            const view = lookup.view;
            if (view.incomplete) {
              const raced = await findReplay();
              if (raced !== undefined) {
                res.status(200).json(raced);
                return;
              }
              throw new LiveTranscriptIncompleteError({
                keptSegments: view.segmentCount,
                overflowSegments: view.overflowCount,
                gapSegments: view.gapCount,
              });
            }
            if (view.transcript.trim().length > 0) {
              transcript = view.transcript;
              durableSessionId = sessionId;
              liveMeetingSessionId = sessionId;
              liveParticipants = view.participantUserIds;
            } else if (namedSessionId !== undefined || sentinel) {
              throw new BadRequestError(NO_SPEECH_NOTICE);
            } else if (isLiveSessionKey(sessionId)) {
              const raced = await findReplay();
              if (raced !== undefined) {
                res.status(200).json(raced);
                return;
              }
              throw new LiveSessionExpiredError();
            } else {
              // Legacy unprefixed known-but-empty: client copy saves, as before.
              durableSessionId = sessionId;
              liveMeetingSessionId = sessionId;
              liveParticipants = view.participantUserIds;
            }
          }
        } else if (
          namedSessionId !== undefined ||
          ("transcript" in body && body.idempotencyKey !== undefined)
        ) {
          const key = namedSessionId ?? legacyKey!;
          const room = roomCallSessions(getRoom(claims.workspaceId));
          let found = room?.callSessionForKey(body.zoneId, key);
          const sentinel =
            "transcript" in body && body.transcript === SESSION_ONLY_TRANSCRIPT;
          if (found) {
            if (
              found.participantUserIds !== undefined &&
              found.participantUserIds.length > 0 &&
              !found.participantUserIds.includes(claims.userId)
            ) {
              throw new LiveSessionForbiddenError();
            }
            // Bounded drain (V2-3B.3, in-memory path): poll the session
            // view until its counts settle (or the bound elapses) so
            // finals already in flight commit before the snapshot
            // below; announce the ending only once the view is
            // non-empty/incomplete (an empty end answers no-speech and
            // must not fence the still-live call). The checks after
            // this loop run against the final drained view.
            {
              let announced = false;
              const maybeAnnounce = (candidate: NonNullable<typeof found>): void => {
                if (announced) return;
                if (candidate.transcript.trim().length === 0 && !candidate.incomplete) return;
                announced = true;
                room?.announceCallSession?.(body.zoneId, key, "drained");
              };
              maybeAnnounce(found);
              // Participant confirmations (completion): same fail-closed
              // gating as the durable path — a started attempt binds;
              // only no-attempt (legacy/empty) reaches the stability loop.
              const attempt = await runEndAttempt(body.zoneId, key);
              const attemptOutcome = attempt?.outcome ?? null;
              if (
                attemptOutcome &&
                (attemptOutcome.unresolved > 0 || attemptOutcome.missing > 0)
              ) {
                const fresh = room?.callSessionForKey(body.zoneId, key) ?? found;
                const raced = await findReplay();
                if (raced !== undefined) {
                  res.status(200).json(raced);
                  return;
                }
                throw new LiveTranscriptIncompleteError({
                  keptSegments: fresh.segmentCount ?? 0,
                  overflowSegments: fresh.overflowCount ?? 0,
                  gapSegments: fresh.gapCount ?? 0,
                  unresolvedPending: attemptOutcome.unresolvedPending,
                });
              }
              if (attempt && !attempt.hasLegacy) {
                found = room?.callSessionForKey(body.zoneId, key) ?? found;
              } else {
              const memSignature = (candidate: typeof found): string =>
                candidate === undefined
                  ? "unknown"
                  : [
                      candidate.segmentCount ?? 0,
                      candidate.overflowCount ?? 0,
                      candidate.gapCount ?? 0,
                      candidate.incomplete ? 1 : 0,
                      candidate.transcript.length,
                    ].join(":");
              const deadline = Date.now() + drainMaxMs;
              let stable = 0;
              let stabilized = false;
              let signature = memSignature(found);
              while (Date.now() < deadline) {
                await sleepMs(drainPollMs);
                const next = room?.callSessionForKey(body.zoneId, key);
                if (next === undefined) {
                  found = next;
                  break;
                }
                maybeAnnounce(next);
                const nextSignature = memSignature(next);
                stable = nextSignature === signature ? stable + 1 : 0;
                signature = nextSignature;
                found = next;
                if (stable >= drainStablePolls) {
                  stabilized = true;
                  break;
                }
              }
              if (found === undefined) {
                const raced = await findReplay();
                if (raced !== undefined) {
                  res.status(200).json(raced);
                  return;
                }
                throw new LiveSessionExpiredError();
              }
              // Never settled within the bound (lead correction):
              // explicit recoverable incomplete, never a partial save.
              // The session stays unclosed; a retry may stabilise.
              if (!stabilized && (found.segmentCount ?? 0) > 0) {
                const raced = await findReplay();
                if (raced !== undefined) {
                  res.status(200).json(raced);
                  return;
                }
                throw new LiveTranscriptIncompleteError({
                  keptSegments: found.segmentCount ?? 0,
                  overflowSegments: found.overflowCount ?? 0,
                  gapSegments: found.gapCount ?? 0,
                });
              }
              }
              if (
                found.participantUserIds !== undefined &&
                found.participantUserIds.length > 0 &&
                !found.participantUserIds.includes(claims.userId)
              ) {
                throw new LiveSessionForbiddenError();
              }
            }
            if (found.incomplete) {
              // Incomplete capture (size bound/gaps): never save kept
              // lines as complete. Distinct 409 with safe counts; the
              // session stays unclosed for expiry/eviction.
              const raced = await findReplay();
              if (raced !== undefined) {
                res.status(200).json(raced);
                return;
              }
              throw new LiveTranscriptIncompleteError({
                keptSegments: found.segmentCount ?? 0,
                overflowSegments: found.overflowCount ?? 0,
                gapSegments: found.gapCount ?? 0,
              });
            }
            if (found.transcript.trim().length > 0) {
              transcript = found.transcript;
            } else if (sentinel || namedSessionId !== undefined) {
              throw new BadRequestError(NO_SPEECH_NOTICE);
            } else if (isLiveSessionKey(key)) {
              // Known live session, but its authoritative finals are
              // missing: never save the client's copy as the record.
              const raced = await findReplay();
              if (raced !== undefined) {
                res.status(200).json(raced);
                return;
              }
              throw new LiveSessionExpiredError();
            }
            // Legacy unprefixed key with a matching but empty-buffer
            // session: the client's transcript saves and closes, as
            // before the live prefix existed.
            liveSessionRoom = room;
            liveSessionId = found.session.id;
            liveMeetingSessionId = found.session.id;
            liveParticipants = found.participantUserIds
              ? [...found.participantUserIds]
              : undefined;
          } else if (sentinel) {
            throw new BadRequestError(NO_SPEECH_NOTICE);
          } else if (namedSessionId !== undefined || isLiveSessionKey(key)) {
            // Unknown live key for this room: restart, expiry/eviction
            // or mismatched room. Reject recoverable — create nothing,
            // run no inference — unless a concurrent winner has just
            // committed this key, whose original result returns first.
            const raced = await findReplay();
            if (raced !== undefined) {
              res.status(200).json(raced);
              return;
            }
            throw new LiveSessionExpiredError();
          }
          // Unknown unprefixed key: an ordinary keyed submission
          // (pasted attempt or pre-fix mint), saved as before.
        }
        if (isLiveEnd && durableSessionId === null && liveSessionId === null) {
          // A named live end no store/room resolved (no capable room in
          // this process): recoverable, exactly like an unknown key.
          const raced = await findReplay();
          if (raced !== undefined) {
            res.status(200).json(raced);
            return;
          }
          throw new LiveSessionExpiredError();
        }
        // One in-flight live end per session key (V2-3B.3): concurrent
        // duplicate ends queue here instead of duplicating inference.
        // On acquiring the slot, a winner that already committed
        // returns its original result via the replay check — no second
        // extraction. The slot is released in the finally below.
        let releaseLiveEndSlot: (() => void) | undefined;
        if (
          submissionKey !== undefined &&
          (namedSessionId !== undefined || isLiveSessionKey(submissionKey))
        ) {
          releaseLiveEndSlot = await acquireLiveEndSlot(
            `${claims.workspaceId}:${submissionKey}`,
          );
          const raced = await findReplay();
          if (raced !== undefined) {
            releaseLiveEndSlot();
            res.status(200).json(raced);
            return;
          }
        }
        try {
        const snapshot = await readSnapshot(deps.repo, claims);
        const existingPending = await deps.repo.changes(claims, { status: "pending" });
        // Chosen up front so the atomic save can single-winner keyed
        // submissions: a concurrent loser keeps its own (discarded)
        // meeting/changes ids and returns the winner's instead.
        const meetingId = randomUUID();
        const { extraction, changes } = await processMeeting({
          // Owner decision 4 (2026-11-04): a scripted demo transcript (`fixture`) always
          // extracts through the deterministic FixtureLlm, so the demo's changes and its
          // "Acme sync" receipt never vary with the live model. Real transcripts (calls,
          // captions) and Ask keep the configured client.
          llm: "fixture" in body ? SCRIPTED_MEETING_LLM : deps.llm,
          transcript,
          context: meetingContext(body.zoneId, snapshot),
          snapshot,
          agenda,
          existingPending,
          meetingId,
          legacyFixture: "fixture" in body,
        });
        const entityLinks = resolveMeetingProjectLinks(
          claims,
          meetingId,
          body.zoneId,
          snapshot,
          changes,
        );
        const meetingInput = {
          id: meetingId,
          zoneId: body.zoneId,
          transcript,
          summary: extraction.summary,
          decisions: extraction.decisions,
          agenda,
          bookingId,
          clientRequestId: submissionKey,
          ...(liveMeetingSessionId !== undefined ? { liveSessionId: liveMeetingSessionId } : {}),
          ...(liveParticipants !== undefined
            ? { liveParticipantUserIds: liveParticipants }
            : {}),
          ...(entityLinks.length > 0 ? { entityLinks } : {}),
        };
        const tagged: ProposedChange[] = changes.map((change) => ({
          ...change,
          sourceMeetingId: meetingId,
        }));
        if (deps.repo.saveMeetingWithChanges !== undefined) {
          const saved = await deps.repo.saveMeetingWithChanges(claims, meetingInput, tagged);
          if (!saved.created) {
            const existing = await deps.repo.changes(claims, { meetingId: saved.meeting.id });
            res.status(200).json(
              MeetingProcessResult.parse({ meetingId: saved.meeting.id, proposedChanges: existing }),
            );
            return;
          }
          const result = MeetingProcessResult.parse({
            meetingId: saved.meeting.id,
            proposedChanges: tagged,
          });
          await completeLiveClose(saved.meeting.id);
          deps.bus.recordsChanged(claims.workspaceId, ["meetings", "proposed_changes"]);
          res.status(201).json(result);
          return;
        }
        const meeting = await deps.repo.createMeeting(claims, meetingInput);
        if (meeting.id !== meetingId) {
          // Fallback repos without the atomic save: a different id means
          // another concurrent submission won; return its proposals.
          const existing = await deps.repo.changes(claims, { meetingId: meeting.id });
          res.status(200).json(
            MeetingProcessResult.parse({ meetingId: meeting.id, proposedChanges: existing }),
          );
          return;
        }
        const result = MeetingProcessResult.parse({
          meetingId: meeting.id,
          proposedChanges: tagged,
        });
        await deps.repo.saveChanges(claims, result.proposedChanges);
        await completeLiveClose(meeting.id);
        deps.bus.recordsChanged(claims.workspaceId, ["meetings", "proposed_changes"]);
        res.status(201).json(result);
        } finally {
          releaseLiveEndSlot?.();
        }
      } catch (error) {
        sendError(res, error);
      }
    })();
  });

  app.get("/meetings/:id", auth, limit, (req, res) => {
    void handle(req, res, async () => {
      const meeting = await deps.repo.meeting(claimsOf(req), parseId(req.params["id"] ?? ""));
      if (!meeting) {
        throw new NotFoundError(`unknown meeting ${req.params["id"]}`);
      }
      return Meeting.parse(meeting);
    });
  });

  app.get("/proposed-changes", auth, limit, (req, res) => {
    void handle(req, res, async () => {
      const parsed = ProposedChangeQuery.safeParse({
        status: firstQuery(req.query["status"]),
        meetingId: firstQuery(req.query["meetingId"]),
      });
      if (!parsed.success) {
        throw new BadRequestError(`bad query: ${issuesText(parsed.error.issues)}`);
      }
      return ProposedChangeList.parse({
        changes: await deps.repo.changes(claimsOf(req), parsed.data),
      });
    });
  });

  app.post("/proposed-changes/:id/approve", auth, limit, (req, res) => {
    void handle(req, res, async () => {
      const claims = claimsOf(req);
      const id = parseId(req.params["id"] ?? "");
      const change = await deps.repo.change(claims, id);
      if (!change) {
        throw new NotFoundError(`unknown change ${id}`);
      }
      // The repo transaction runs first; only after it commits do live rooms
      // hear about it. A change that is no longer pending answers 409.
      await deps.repo.approveChange(claims, id);
      deps.bus.recordsChanged(claims.workspaceId, kindsForChange(change.type));
      return OkResult.parse({ ok: true });
    });
  });

  app.post("/proposed-changes/:id/reject", auth, limit, (req, res) => {
    void handle(req, res, async () => {
      const claims = claimsOf(req);
      const id = parseId(req.params["id"] ?? "");
      const change = await deps.repo.change(claims, id);
      if (!change) {
        throw new NotFoundError(`unknown change ${id}`);
      }
      await deps.repo.rejectChange(claims, id);
      deps.bus.recordsChanged(claims.workspaceId, ["proposed_changes"]);
      return OkResult.parse({ ok: true });
    });
  });

  app.post("/calls/token", auth, limit, (req, res) => {
    void handle(req, res, async () => {
      const parsed = CallTokenRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new BadRequestError(`bad call token request: ${issuesText(parsed.error.issues)}`);
      }
      const claims = claimsOf(req);
      return issueCallToken({
        env: deps.env,
        claims,
        zoneId: parsed.data.zoneId,
        sessionIdFor: async (workspaceId, zoneId) => {
          if (deps.liveTranscripts) {
            // A cancelled or failed connection must not gain transcript
            // history. Only call_admit binds a participant after joining.
            const info = await deps.liveTranscripts.ensureSession(claims, zoneId, {
              admitParticipant: false,
            });
            const room = roomCallSessions(getRoom(workspaceId));
            room?.announceCallSession?.(zoneId, info.sessionId, "active");
            return info.sessionId;
          }
          return liveCallSessionId(workspaceId, zoneId);
        },
      });
    });
  });

  // P6-0 slots (ARCHITECTURE.md 12.10): one authed router for the office-life features.
  // Each mount adds its routes here; the lanes own the feature files, these lines stay.
  // The router is mounted pathlessly, so its auth+limit middleware must only run for lane
  // prefixes: otherwise /ask (registered after) would pay auth+limit twice, and unmatched
  // paths would 401 instead of 404.
  const p6 = Router();
  p6.use((req, res, next) => {
    const path = req.path;
    const isLane = P6_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
    if (!isLane) {
      next();
      return;
    }
    void auth(req, res, () => limit(req, res, next));
  });
  if (deps.bookings) mountBookingRoutes(p6, deps);
  if (deps.notes) mountNoteRoutes(p6, deps);
  if (deps.board) mountBoardRoutes(p6, deps);
  if (deps.receipts) mountReceiptRoutes(p6, deps);
  app.use(p6);

  app.post("/ask", auth, limit, (req, res) => {
    void handle(req, res, async () => {
      const parsed = AskRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new BadRequestError(`bad question: ${issuesText(parsed.error.issues)}`);
      }
      const claims = claimsOf(req);
      return AskResult.parse(
        await askQuestion({
          repo: deps.repo,
          claims,
          userId: claims.userId,
          question: parsed.data.question,
          llm: deps.llm,
        }),
      );
    });
  });

  /**
   * V2 ask: grounded claims over structured records + FTS statements,
   * with validation, partial answers and clarification. Gated off by
   * default (503 `v2_disabled`, same shape as `calls_off`); the legacy
   * `/ask` above is untouched. The memory store is already gated by
   * `V2_ENABLED` in deps; when Postgres/DB is absent the structured
   * path still answers from records.
   */
  app.post("/ask/v2", auth, limit, (req, res) => {
    void (async () => {
      try {
        if (!deps.v2Enabled) {
          res.status(503).json({ error: "v2_disabled", message: "V2 ask is disabled (V2_ENABLED)" });
          return;
        }
        const parsed = AskV2Request.safeParse(req.body);
        if (!parsed.success) {
          throw new BadRequestError(`bad v2 question: ${issuesText(parsed.error.issues)}`);
        }
        const claims = claimsOf(req);
        res.json(
          AskV2Response.parse(
            await askV2Question({
              repo: deps.repo,
              store: deps.memory,
              claims,
              llm: deps.llm,
              question: parsed.data.question,
              asOf: parsed.data.asOf,
              timezone: parsed.data.timezone,
              priorTurns: parsed.data.priorTurns,
            }),
          ),
        );
      } catch (error) {
        sendError(res, error);
      }
    })();
  });
}
