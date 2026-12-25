import { z } from "zod";
import { ZONES } from "../world/index.js";

/**
 * Calls, status and rooms (M1; decisions Q7, Q7a, Q8, Q9, Q47 in docs/rethink/QUESTIONNAIRE.md).
 * Pure rules shared by the room (which decides) and the client (which labels its buttons).
 */

/** What a person chose. */
export const Status = z.enum(["available", "busy", "dnd"]);
export type Status = z.infer<typeof Status>;

/** What others see: the chosen status, overridden while in a call or meeting. */
export type Presence = Status | "in_call" | "in_meeting";

export const CallKind = z.enum(["call", "meeting"]);
export type CallKind = z.infer<typeof CallKind>;

/** Business calls are transcribed (from M5) and feed the records; personal ones never are. */
export const Privacy = z.enum(["personal", "business"]);
export type Privacy = z.infer<typeof Privacy>;

/** Per-room door (Q9): walk in, knock and be let in, or invite only. */
export const RoomAccess = z.enum(["open", "knock", "locked"]);
export type RoomAccess = z.infer<typeof RoomAccess>;
export const DEFAULT_ROOM_ACCESS: RoomAccess = "knock";

const ROOM_TYPES = new Set(["meeting_room", "customer_room", "project_room"]);
/** The zones that are rooms: each holds one room call. */
export const ROOM_ZONES = ZONES.filter((zone) => ROOM_TYPES.has(zone.type));
export const isRoomZone = (zoneId: string): boolean => ROOM_ZONES.some((zone) => zone.id === zoneId);

/** Seconds a call rings before it turns into a call request. */
export const RING_SECONDS = 30;

export function presenceOf(status: Status, callKind: CallKind | null): Presence {
  if (callKind === "meeting") return "in_meeting";
  if (callKind === "call") return "in_call";
  return status;
}

/** Q47: Available rings; busy or already talking becomes a request; DND takes messages only. */
export function ringDecision(presence: Presence): "ring" | "request" | "message_only" {
  if (presence === "available") return "ring";
  if (presence === "dnd") return "message_only";
  return "request";
}

/** Q7a: client and project rooms start as business; meeting rooms, the floor and direct calls personal. */
export function defaultPrivacy(place: string | null): Privacy {
  const zone = place ? ZONES.find((z) => z.id === place) : undefined;
  return zone && (zone.type === "customer_room" || zone.type === "project_room") ? "business" : "personal";
}

/** A room call is a meeting; elsewhere a third person turns a call into one (Q7). */
export function callKindFor(place: string | null, memberCount: number): CallKind {
  return place !== null || memberCount >= 3 ? "meeting" : "call";
}

/** Q7a: the starter may switch either way; anyone in the call may switch to personal. */
export function canSetPrivacy(isStarter: boolean, to: Privacy): boolean {
  return isStarter || to === "personal";
}

export const PRESENCE_LABEL: Record<Presence, string> = {
  available: "Available",
  busy: "Busy",
  dnd: "Do not disturb",
  in_call: "In a call",
  in_meeting: "In a meeting",
};
