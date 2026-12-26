import { z } from "zod";
import { CallKind, Privacy, RoomAccess, Status } from "./calls.js";
import { CHAT_MAX } from "./chat.js";
import { DISPLAY_NAME_MAX, DISPLAY_NAME_MIN, Role } from "../access/index.js";
import { Emote } from "../people/actions.js";
import { Look } from "../people/look.js";

export * from "./calls.js";
export * from "./chat.js";

/**
 * The socket contract between the web client and the office room (M0: movement only).
 * Calls, chat, status and records join in later milestones (docs/rethink/ROADMAP.md).
 */

/** Bumped whenever a message shape changes; the room refuses other versions. */
export const PROTOCOL_VERSION = 11;

/** The fixed simulation rate the server (authority) and the client (prediction) both step at. */
export const TICK_HZ = 20;
export const TICK_DT = 1 / TICK_HZ;

/** Remote people are drawn this far behind their newest snapshot, so movement interpolates. */
export const INTERP_DELAY_MS = 100;
/** Position errors above this snap instead of easing (prediction) or sliding (interpolation). */
export const SNAP_DISTANCE = 0.3;
/** Most movement messages a client may send per second before they are dropped. */
export const MOVE_RATE_PER_SECOND = 30;
/** Seconds a dropped connection may come back before its avatar leaves. */
export const RECONNECT_SECONDS = 20;
/** The socket closes with this when an admin removed the person, or their demo ended: there is nothing to reconnect to. */
export const CLOSE_REMOVED = 4403;
/** The socket closes with this when the same person came into the office in another tab or browser: the newest one stays. */
export const CLOSE_ELSEWHERE = 4409;

/** The demo's scripted colleagues are people in the room without a browser: their session ids say so. */
export const scriptedId = (key: string): string => `scripted:${key}`;
export const isScripted = (sessionId: string): boolean => sessionId.startsWith("scripted:");

export const Seq = z.number().int().nonnegative();
export type Seq = z.infer<typeof Seq>;

/** One world axis of a held-key intent. */
export const Axis = z.union([z.literal(-1), z.literal(0), z.literal(1)]);
export type Axis = z.infer<typeof Axis>;

/**
 * Joining the office (M3): signed in, with the Supabase access token (the server reads who you
 * are and your role from it); or, in development only, with a display name and a random id the
 * browser keeps (`?name=`, the e2e tests). The server refuses name joins in production.
 */
export const JoinOptions = z.union([
  z.object({ protocol: z.number().int(), accessToken: z.string().min(20).max(4096) }).strict(),
  z
    .object({
      protocol: z.number().int(),
      displayName: z.string().trim().min(DISPLAY_NAME_MIN).max(DISPLAY_NAME_MAX),
      userId: z.string().regex(/^[a-zA-Z0-9_-]{8,64}$/),
    })
    .strict(),
]);
export type JoinOptions = z.infer<typeof JoinOptions>;

/** Held keys on world axes, sent at `TICK_HZ` while held and once more on release. */
export const MoveIntent = z
  .object({
    seq: Seq,
    dx: Axis,
    dz: Axis,
  })
  .strict();
export type MoveIntent = z.infer<typeof MoveIntent>;

/** A floor click; the server routes with `findPath` and ignores unwalkable targets. */
export const MoveTarget = z
  .object({
    seq: Seq,
    x: z.number().finite(),
    z: z.number().finite(),
  })
  .strict();
export type MoveTarget = z.infer<typeof MoveTarget>;

/** Poses the M0 movement can produce (sitting and other activities come with M9). */
export const Pose = z.enum(["stand", "walk"]);
export type Pose = z.infer<typeof Pose>;

/** One person as synced; the server's Colyseus schema mirrors these fields. */
export const PlayerView = z
  .object({
    id: z.string().min(1),
    userId: z.string().min(1),
    name: z.string().min(1),
    x: z.number().finite(),
    z: z.number().finite(),
    facing: z.number().finite(),
    pose: Pose,
    speed: z.number().finite().nonnegative(),
    lastSeq: z.number().int().nonnegative(),
    status: Status,
    /** Their office role: guests wear a badge. */
    role: Role,
    /** The call they are in, or "" (the schema cannot hold null). */
    callId: z.string(),
    /** M9: "" | sit | type, the seat they are in ("" if none), an emote playing ("" if none). */
    action: z.string(),
    seat: z.string(),
    emote: z.string(),
    /** M9: their look as JSON text (`readLook` reads it; "" is the default for their id). */
    look: z.string(),
  })
  .strict();
export type PlayerView = z.infer<typeof PlayerView>;

/** One call or meeting as synced. `place` is a room zone id, or "" for the floor / a direct call. */
export const CallView = z
  .object({
    id: z.string().min(1),
    kind: CallKind,
    privacy: Privacy,
    place: z.string(),
    /** Session ids of the people in it. */
    members: z.array(z.string()),
    /** Session id of whoever started it (may switch privacy either way). */
    startedBy: z.string(),
  })
  .strict();
export type CallView = z.infer<typeof CallView>;

const Id = z.string().min(1).max(80);
const SessionRef = z.object({ to: Id }).strict();

export const StatusSet = z.object({ status: Status }).strict();
/** Ring someone (walk-up "Talk" or a direct call); from inside a call it invites them to it. */
export const CallStart = SessionRef;
export const CallAnswer = z.object({ callId: Id, accept: z.boolean() }).strict();
export const CallPrivacySet = z.object({ callId: Id, privacy: Privacy }).strict();
/** Turn on sound in a call where nobody can hear you (see `CallToken.quiet`). */
export const CallMediaAsk = z.object({ callId: Id }).strict();
export const RoomJoin = z.object({ zoneId: Id }).strict();
/** M9: sit in a seat (by `Seat.id`), wave and the like, and a new look. */
export const SitDown = z.object({ seatId: z.string().min(1).max(120) }).strict();
export const EmotePlay = z.object({ emote: Emote }).strict();
export const LookSet = z.object({ look: Look }).strict();
export const RoomAdmit = z.object({ zoneId: Id, sessionId: Id, admit: z.boolean() }).strict();
export const RoomAccessSet = z.object({ zoneId: Id, access: RoomAccess }).strict();
export const ChatSend = z.object({ channel: Id, text: z.string().trim().min(1).max(CHAT_MAX) }).strict();
export const ChatHistoryRequest = z.object({ channel: Id }).strict();
/** You have read a channel up to now. */
export const ChatSeen = ChatHistoryRequest;
export const RequestDismiss = z.object({ fromUserId: Id }).strict();
/** M4: a client's records changed (the records stay in the database; this only says "reload"). */
export const RecordsChanged = z.object({ clientId: z.string().uuid() }).strict();
export type RecordsChanged = z.infer<typeof RecordsChanged>;

/** Someone is ringing you. */
export type CallRing = { callId: string; fromSession: string; fromName: string };
/** A call you could not take (busy, ringing ran out, DND sends a message instead). */
export type CallRequest = { fromUserId: string; fromSession: string; fromName: string; at: number };
export type Knock = { zoneId: string; sessionId: string; name: string };
/**
 * LiveKit access for the call you are in; null url when calls have no media server configured.
 * `quiet`: everybody else in it is scripted, so no microphone is opened until you ask for it.
 */
export type CallToken = { callId: string; url: string | null; token: string | null; quiet?: boolean };
/** Something said in your business call. */
export type Said = { callId: string; from: string; speaker: string; text: string };
export type Notice = { text: string };

/** Message names on the wire, so neither side spells them by hand. */
export const CLIENT_MESSAGE = {
  moveIntent: "move_intent",
  moveTarget: "move_target",
  statusSet: "status_set",
  callStart: "call_start",
  callAnswer: "call_answer",
  callLeave: "call_leave",
  callPrivacySet: "call_privacy_set",
  callMedia: "call_media",
  roomJoin: "room_join",
  roomAdmit: "room_admit",
  roomAccessSet: "room_access_set",
  chatSend: "chat_send",
  chatHistory: "chat_history",
  chatSeen: "chat_seen",
  requestDismiss: "request_dismiss",
  requestsGet: "requests_get",
  /** The office has loaded and is on your screen. */
  onScreen: "on_screen",
  /** M4: "I changed this client's records": the room tells everyone to reload it. */
  recordsChanged: "records_changed",
  /** M5: a final caption line of your own speech, in a business call. */
  transcriptLine: "transcript_line",
  /** M9: sit in a seat; stand up; play an emote; change your look. */
  sit: "sit",
  stand: "stand",
  emote: "emote",
  lookSet: "look_set",
  /** M10: an admin changes the layout preset or theme. */
  officeSet: "office_set",
} as const;

export const SERVER_MESSAGE = {
  ring: "call_ring",
  ringEnded: "call_ring_ended",
  requests: "call_requests",
  knock: "knock",
  knockEnded: "knock_ended",
  token: "call_token",
  chat: "chat",
  chatHistory: "chat_history",
  /** Messages sent while you were away: { [channel]: count }. */
  chatUnread: "chat_unread",
  /** The rooms you may enter: { role, guestRooms, closedRooms }. Sent on joining and when it changes. */
  pass: "pass",
  notice: "notice",
  recordsChanged: "records_changed",
  /** M5: a line said in your business call: `Said`. */
  caption: "caption",
  /** M5: your meeting's notes are saved: { meetingId, topics, unplaced, proposals }. */
  meetingSaved: "meeting_saved",
  /** M7: the brain writer finished; views of the brain reload. */
  brainChanged: "brain_changed",
} as const;

/**
 * Held screen directions to a world-axes intent for `move_intent`. The camera looks at the floor
 * corner-on, so screen up walks (+1, -1) on (x, z) and screen right walks (+1, +1); each axis is
 * clamped to -1 | 0 | 1.
 */
export function screenToIntent(sx: Axis, sy: Axis): { dx: Axis; dz: Axis } {
  const clamp = (n: number): Axis => (n > 0 ? 1 : n < 0 ? -1 : 0);
  return { dx: clamp(sx + sy), dz: clamp(sx - sy) };
}

/** M10: an admin sets the office's layout preset and/or theme for everyone. */
export const OfficeSet = z.object({ layout: z.string().min(1).max(40).optional(), theme: z.string().min(1).max(40).optional() }).strict();
export type OfficeSet = z.infer<typeof OfficeSet>;
