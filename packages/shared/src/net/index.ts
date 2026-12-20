import { z } from "zod";
import { AvatarLook } from "../people/look.js";
import { PoseSchema } from "../people/pose.js";

/**
 * The multiplayer contract (ARCHITECTURE.md section 4): what the browser and the Colyseus room
 * send each other, and the shape of the synced state. Every object schema is `.strict()`: unknown
 * fields are rejected, so a stale or tampered client fails loudly instead of smuggling state.
 *
 * `seq` counts the client's ticks: every input message (`move_intent`, `move_target`, `go_to`,
 * `activity_start`, `activity_stop`) carries the tick it was made on. The server records `lastSeq`,
 * the seq of the last input it applied for that player, in the synced state; the client reconciles
 * its prediction against the snapshot's `lastSeq` (ARCHITECTURE.md 12.1).
 *
 * The access token is never in these payloads: the SDK carries it as `client.auth.token` and the
 * server reads it in `static onAuth`. `workspaceId` in the join options is only the matchmaking
 * key; authorization comes from the token.
 */

/** Bumped whenever this contract changes incompatibly; the server refuses other protocols. */
export const PROTOCOL_VERSION = 2;

/** Server tick and client prediction rate; one step is `TICK_DT` seconds. */
export const TICK_HZ = 20;
export const TICK_DT = 1 / TICK_HZ;

/** How far behind the latest snapshot remote players are drawn (interpolation buffer). */
export const INTERP_DELAY_MS = 100;

/** A bigger position change between two snapshots is a jump (sit down, stand up): snap, never slide. */
export const SNAP_DISTANCE = 0.3;

/** Per-connection limits; anything above is dropped and answered with `rate_limited`. */
export const MOVE_RATE_PER_SECOND = 30;
export const CHAT_RATE_MAX = 5;
export const CHAT_RATE_WINDOW_S = 10;

/** How long a disconnected player (and their seat reservation) survives for a reconnect. */
export const RECONNECT_SECONDS = 20;

/** Proximity hysteresis: enter within 3 m, leave past 4 m. */
export const PROXIMITY_ENTER_M = 3;
export const PROXIMITY_LEAVE_M = 4;

/** Display names and chat text, after trimming. */
export const DISPLAY_NAME_MIN = 1;
export const DISPLAY_NAME_MAX = 40;
export const CHAT_TEXT_MAX = 500;

/** Chat messages replayed to a client on join. */
export const CHAT_HISTORY_MAX = 50;

/** The client's tick counter; see the note at the top of this file. */
export const Seq = z.number().int().nonnegative();
export type Seq = z.infer<typeof Seq>;

/** One world axis of a held-key intent. */
export const Axis = z.union([z.literal(-1), z.literal(0), z.literal(1)]);
export type Axis = z.infer<typeof Axis>;

export const JoinOptions = z.object({
  protocol: z.number().int(),
  displayName: z.string().trim().min(DISPLAY_NAME_MIN).max(DISPLAY_NAME_MAX),
  workspaceId: z.string().min(1),
  look: AvatarLook,
}).strict();
export type JoinOptions = z.infer<typeof JoinOptions>;

/** What a verified token resolves to, in both auth modes; the `Repo` takes it on every call. */
export const AuthClaims = z.object({
  userId: z.string().min(1),
  name: z.string().min(1),
  workspaceId: z.string().min(1),
}).strict();
export type AuthClaims = z.infer<typeof AuthClaims>;

// Client to server.

/** Held keys on world axes, sent at `TICK_HZ` while held and once more on release. */
export const MoveIntent = z.object({
  seq: Seq,
  dx: Axis,
  dz: Axis,
  run: z.boolean(),
}).strict();
export type MoveIntent = z.infer<typeof MoveIntent>;

/** A floor click; the server routes with `findPath` and rejects unwalkable targets. */
export const MoveTarget = z.object({
  seq: Seq,
  x: z.number().finite(),
  z: z.number().finite(),
}).strict();
export type MoveTarget = z.infer<typeof MoveTarget>;

/** A desk seat id (`seat:x,z`) or a counter spot id; the server checks it is known and free. */
export const ActivityStart = z.object({
  seq: Seq,
  targetId: z.string().min(1),
}).strict();
export type ActivityStart = z.infer<typeof ActivityStart>;

export const ActivityStop = z.object({
  seq: Seq,
}).strict();
export type ActivityStop = z.infer<typeof ActivityStop>;

export const ChatSend = z.object({
  text: z.string().trim().min(1).max(CHAT_TEXT_MAX),
}).strict();
export type ChatSend = z.infer<typeof ChatSend>;

/**
 * Ask for the recent chat. History is pulled, not pushed on join: a join-time push
 * can arrive before the client registers its handler and gets dropped with a
 * warning, so the client requests it once its handlers are attached.
 */
export const HistoryRequest = z.object({}).strict();
export type HistoryRequest = z.infer<typeof HistoryRequest>;

/**
 * DEV ONLY (`__officeDebug.teleport`): move the sender instantly. The server refuses
 * it in production and rejects unwalkable targets, so the no-walls invariant holds.
 */
export const TeleportAdmin = z.object({
  x: z.number().finite(),
  z: z.number().finite(),
}).strict();
export type TeleportAdmin = z.infer<typeof TeleportAdmin>;

/**
 * One caption segment from the browser speech recognizer (Phase 5).
 *
 * Durable live sessions (V2-3B.2): a scoped send carries the complete
 * session identity group — server-issued `sessionId`, a stable per-
 * utterance `segmentId` (interims and the final of one utterance share
 * it), the sending `trackId`, and the per-(session, track) `clientSeq`
 * (1-based, assigned at utterance start and reused verbatim on retry).
 * The group is all-or-nothing: a partial group is invalid, never
 * silently completed server-side. Absent group = legacy send: it may
 * broadcast live and buffer in non-call zones exactly as before, but in
 * a callable zone it is never stored as a durable segment and never
 * satisfies a live session check. `startMs`/`endMs` are recognizer
 * offsets when the engine supplies real ones; absent means unknown —
 * the server flags gaps rather than fabricating times.
 */
export const CaptionSend = z.object({
  text: z.string().trim().min(1).max(CHAT_TEXT_MAX),
  final: z.boolean(),
  ts: z.number().int().nonnegative(),
  sessionId: z.string().min(1).max(120).optional(),
  segmentId: z.string().min(1).max(120).optional(),
  trackId: z.string().min(1).max(120).optional(),
  clientSeq: z.number().int().positive().optional(),
  startMs: z.number().int().nonnegative().optional(),
  endMs: z.number().int().nonnegative().optional(),
}).strict().superRefine((value, ctx) => {
  const group = [value.sessionId, value.segmentId, value.trackId, value.clientSeq];
  const present = group.filter((field) => field !== undefined).length;
  if (present !== 0 && present !== group.length) {
    ctx.addIssue({
      code: "custom",
      message: "scoped captions require sessionId, segmentId, trackId and clientSeq together",
    });
  }
  if (value.startMs !== undefined && value.endMs !== undefined && value.endMs < value.startMs) {
    ctx.addIssue({ code: "custom", message: "endMs must not precede startMs" });
  }
});
export type CaptionSend = z.infer<typeof CaptionSend>;

export const Status = z.enum(["available", "working", "on_break", "in_meeting", "away"]);
export type Status = z.infer<typeof Status>;

export const StatusSet = z.object({
  status: Status,
}).strict();

/**
 * Explicit call admission (V2-3B.2 lead correction): the client sends
 * this only after an explicit Join (microphone or listen-only) for the
 * named zone/session. The server binds admission to the current
 * authenticated connection; movement into a room, knowledge of the
 * session id, or a first caption never grants it. `call_leave` revokes
 * admission for that connection (participant history for saved records
 * is kept; live delivery and caption acceptance stop immediately).
 */
export const CallAdmit = z.object({
  zoneId: z.string().min(1),
  sessionId: z.string().min(1).max(120),
  /**
   * Capability declaration (V2-3B.3 completion): this client implements
   * the end-confirmation reply (`call_end_confirm`) and must be asked
   * before a live save. Declared EXPLICITLY at admission — the server
   * never infers legacy support from silence. Absent/false = legacy
   * client (stability-drain fallback applies to its ends).
   */
  endConfirm: z.boolean().optional(),
}).strict();
export type CallAdmit = z.infer<typeof CallAdmit>;

export const CallLeave = z.object({
  zoneId: z.string().min(1),
  sessionId: z.string().min(1).max(120),
}).strict();
export type CallLeave = z.infer<typeof CallLeave>;
export type StatusSet = z.infer<typeof StatusSet>;

export const LookSet = z.object({
  look: AvatarLook,
}).strict();
export type LookSet = z.infer<typeof LookSet>;

export const GoToPlace = z.enum(["desk", "break"]);
export type GoToPlace = z.infer<typeof GoToPlace>;

/**
 * Phase 6: status decides where a person is (ARCHITECTURE.md 12.10). The server sets the
 * status (`desk` gives `working`, `break` gives `on_break`) and walks the player there
 * through the activity pipeline: home desk (sit, type) or the nearest free counter spot.
 * `status_set` never moves anyone. A player with no home desk gets the status only, and
 * `error no_home_desk`.
 */
export const GoTo = z.object({
  seq: Seq,
  place: GoToPlace,
}).strict();
export type GoTo = z.infer<typeof GoTo>;

// Server to client.

export const ChatMessage = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  name: z.string().min(1),
  text: z.string().min(1).max(CHAT_TEXT_MAX),
  ts: z.number().int().nonnegative(),
}).strict();
export type ChatMessage = z.infer<typeof ChatMessage>;

/** The last `CHAT_HISTORY_MAX` messages, sent on join. */
export const ChatHistory = z.object({
  messages: z.array(ChatMessage).max(CHAT_HISTORY_MAX),
}).strict();
export type ChatHistory = z.infer<typeof ChatHistory>;

/**
 * A caption broadcast to the people in the speaker's zone (Phase 5).
 * Scoped broadcasts additionally carry the authenticated `userId`
 * (server-derived, never client-supplied), the session/segment/track
 * identity and the server-assigned `serverSeq`; legacy broadcasts omit
 * them so older clients keep parsing exactly the old shape.
 */
export const Caption = z.object({
  name: z.string().min(1),
  text: z.string().min(1).max(CHAT_TEXT_MAX),
  final: z.boolean(),
  ts: z.number().int().nonnegative(),
  userId: z.string().min(1).optional(),
  sessionId: z.string().min(1).max(120).optional(),
  segmentId: z.string().min(1).max(120).optional(),
  trackId: z.string().min(1).max(120).optional(),
  clientSeq: z.number().int().positive().optional(),
  serverSeq: z.number().int().positive().optional(),
}).strict();
export type Caption = z.infer<typeof Caption>;

/**
 * Server acknowledgement for one scoped final segment, sent only after
 * the durable commit (or the in-memory equivalent) decides its fate.
 * `stored` = newly committed with `serverSeq`; `duplicate` = the same
 * segment identity already committed (retry-safe, no second row);
 * `overflow` = size bound refused it (session incomplete, counts are
 * safe metadata only); `conflict` = segment/sequence identity reused
 * with different content; `rejected` = session/zone/participant/track
 * check failed; `unscoped` = legacy send in a callable zone (broadcast
 * live only, never stored). Acknowledgements never carry caption text.
 */
export const CaptionAckStatus = z.enum([
  "stored",
  "duplicate",
  "overflow",
  "conflict",
  "rejected",
  "unscoped",
]);
export type CaptionAckStatus = z.infer<typeof CaptionAckStatus>;

export const CaptionAck = z.object({
  sessionId: z.string().min(1),
  segmentId: z.string().min(1),
  trackId: z.string().min(1).optional(),
  clientSeq: z.number().int().positive().optional(),
  serverSeq: z.number().int().positive().optional(),
  status: CaptionAckStatus,
  /** Machine-readable refusal reason for conflict/rejected; never text. */
  reason: z.string().min(1).max(120).optional(),
  incomplete: z.boolean().optional(),
  gap: z.boolean().optional(),
  keptSegments: z.number().int().nonnegative().optional(),
  overflowSegments: z.number().int().nonnegative().optional(),
}).strict();
export type CaptionAck = z.infer<typeof CaptionAck>;

/**
 * Call-session state announcement (V2-3B.2): the server-issued logical
 * session for a callable zone, sent when it is minted/adopted/reopened
 * (`active`), when the zone empties (`drained` — the session can still
 * be ended within the drain window but accepts no new finals), and
 * after a successful live save (`closed` — clients must stop capture
 * for that session immediately). This replaces reading the session id
 * out of the LiveKit token for the office-room caption path; the token
 * still carries it as metadata for older clients.
 */
export const CallSessionState = z.enum(["active", "drained", "closed"]);
export type CallSessionState = z.infer<typeof CallSessionState>;

export const CallSessionMessage = z.object({
  zoneId: z.string().min(1),
  sessionId: z.string().min(1),
  state: CallSessionState,
}).strict();
export type CallSessionMessage = z.infer<typeof CallSessionMessage>;

/**
 * End-of-meeting participant confirmation (V2-3B.3 completion, owner
 * approved 16 December): when a live end is posted, the server starts
 * ONE attempt (fresh `attemptId`, original session key unchanged),
 * snapshots the admitted connections for the session, and sends each
 * a scoped `CallEndRequest`. After stopping capture and flushing its
 * pending finals to a post-commit ack, each connection replies
 * `CallEndConfirm` with `ready` (nothing pending) or `unresolved`
 * (with the still-pending count) — never speech text. Only a matching
 * session/zone/attempt reply from a snapshotted connection counts;
 * silence, departure, rejection or a stale attempt can never
 * substitute for a positive confirmation. Additive message types:
 * `PROTOCOL_VERSION` stays 2 — older servers never send the request
 * (clients fall back to the stability-drain end) and older clients
 * ignore it (their ends use that same legacy path server-side).
 */
export const CallEndRequest = z.object({
  zoneId: z.string().min(1),
  sessionId: z.string().min(1).max(120),
  attemptId: z.string().min(1).max(120),
}).strict();
export type CallEndRequest = z.infer<typeof CallEndRequest>;

export const CallEndConfirmStatus = z.enum(["ready", "unresolved"]);
export type CallEndConfirmStatus = z.infer<typeof CallEndConfirmStatus>;

export const CallEndConfirm = z.object({
  zoneId: z.string().min(1),
  sessionId: z.string().min(1).max(120),
  attemptId: z.string().min(1).max(120),
  status: CallEndConfirmStatus,
  /** Finals still unconfirmed at reply time (0 when ready; counts only). */
  pendingCount: z.number().int().nonnegative(),
}).strict();
export type CallEndConfirm = z.infer<typeof CallEndConfirm>;

/** Someone entered or left a named zone (`zoneId` is the zone entered or left). */
export const ZoneEvent = z.object({
  userId: z.string().min(1),
  zoneId: z.string().min(1),
  kind: z.enum(["enter", "leave"]),
}).strict();
export type ZoneEvent = z.infer<typeof ZoneEvent>;

/** Which queries to refetch; the HTTP contract (`src/api`) re-exports this. */
/** `records`: the workspace's customers and projects (added directly, user-flow step 3). */
export const RecordKind = z.enum(["tasks", "milestones", "commitments", "proposed_changes", "meetings", "bookings", "board", "records"]);
export type RecordKind = z.infer<typeof RecordKind>;

export const RecordsChanged = z.object({
  kinds: z.array(RecordKind),
}).strict();
export type RecordsChanged = z.infer<typeof RecordsChanged>;

/**
 * Phase 6: after a booking is created, each connected invitee gets one of these
 * (ARCHITECTURE.md 12.10). `zoneId` is null for a virtual call-only meeting.
 */
export const MeetingInvite = z.object({
  bookingId: z.string().uuid(),
  zoneId: z.string().min(1).nullable(),
  title: z.string().trim().min(1).max(120),
  hostName: z.string().trim().min(1),
}).strict();
export type MeetingInvite = z.infer<typeof MeetingInvite>;

export const ErrorCode = z.enum([
  "invalid_message",
  "rate_limited",
  "unwalkable",
  "target_taken",
  "unauthorized",
  "protocol_mismatch",
  "no_home_desk",
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ServerError = z.object({
  code: ErrorCode,
  message: z.string().min(1),
}).strict();
export type ServerError = z.infer<typeof ServerError>;

// Synced state. Plain Zod schemas whose inferred types the server's Colyseus schema mirrors,
// field for field (P1-C keeps a test that the names match).

export const PlayerActivity = z.object({
  kind: z.enum(["seat", "counter"]),
  targetId: z.string().min(1),
}).strict();
export type PlayerActivity = z.infer<typeof PlayerActivity>;

export const PlayerView = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  name: z.string().min(1),
  look: AvatarLook,
  x: z.number().finite(),
  z: z.number().finite(),
  facing: z.number().finite(),
  pose: PoseSchema,
  speed: z.number().finite().nonnegative(),
  activity: PlayerActivity.nullable(),
  status: Status,
  zoneId: z.string().min(1).nullable(),
  lastSeq: z.number().int().nonnegative(),
}).strict();
export type PlayerView = z.infer<typeof PlayerView>;

export const NpcView = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  look: AvatarLook,
  x: z.number().finite(),
  z: z.number().finite(),
  facing: z.number().finite(),
  pose: PoseSchema,
  speed: z.number().finite().nonnegative(),
}).strict();
export type NpcView = z.infer<typeof NpcView>;

/** Message names on the wire, so neither side spells them by hand. */
export const CLIENT_MESSAGE = {
  moveIntent: "move_intent",
  moveTarget: "move_target",
  activityStart: "activity_start",
  activityStop: "activity_stop",
  chatSend: "chat_send",
  historyRequest: "history_request",
  teleportAdmin: "teleport_admin",
  captionSend: "caption_send",
  callAdmit: "call_admit",
  callLeave: "call_leave",
  callEndConfirm: "call_end_confirm",
  statusSet: "status_set",
  lookSet: "look_set",
  goTo: "go_to",
} as const;

export const SERVER_MESSAGE = {
  chat: "chat",
  chatHistory: "chat_history",
  caption: "caption",
  captionAck: "caption_ack",
  callSession: "call_session",
  callEndRequest: "call_end_request",
  zoneEvent: "zone_event",
  recordsChanged: "records_changed",
  meetingInvite: "meeting_invite",
  error: "error",
} as const;

/**
 * Held screen directions to a world-axes intent for `move_intent`. The camera looks at the floor
 * corner-on, so screen up walks up the screen (+1, -1) on (x, z) and screen right walks (+1, +1);
 * each axis is clamped to -1 | 0 | 1. Matches the avatar's continuous mapping (Avatar.tsx).
 */
export function screenToIntent(sx: Axis, sy: Axis): { dx: Axis; dz: Axis } {
  const clamp = (n: number): Axis => (n > 0 ? 1 : n < 0 ? -1 : 0);
  return { dx: clamp(sx + sy), dz: clamp(sx - sy) };
}
