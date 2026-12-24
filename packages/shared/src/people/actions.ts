import { z } from "zod";
import { FURNITURE, OFFICE_WALK, WORLD, layoutVersion, zoneAt, type Point } from "../world/index.js";
import { PEOPLE, type BodyInfo } from "./index.js";

/**
 * What a person is doing besides walking (M9): sitting in a chair, typing at a desk, having a
 * drink in a kitchen, and short emotes. The server decides; everyone's client plays the moves.
 */
export const ACTIONS = ["", "sit", "type", "drink"] as const;
export type Action = (typeof ACTIONS)[number];
export const SEATED: ReadonlySet<string> = new Set(["sit", "type"]);

export const EMOTES = ["wave", "clap", "laugh", "nod", "shrug", "agree"] as const;
export const Emote = z.enum(EMOTES);
export type Emote = z.infer<typeof Emote>;
export const EMOTE_LABEL: Record<Emote, string> = { wave: "Wave", clap: "Clap", laugh: "Laugh", nod: "Nod", shrug: "Shrug", agree: "Agree" };
/** Emotes that have a seated version; the others need you standing. */
const SEATED_EMOTE: Partial<Record<Emote, string>> = { clap: "sit_clap", laugh: "sit_laugh", agree: "sit_cheer", wave: "sit_fist_pump" };

const SECONDS = new Map(PEOPLE.moves.flatMap((m) => m.clips.map((c) => [c.name, c.seconds] as const)));
/** The clip an emote plays, standing or seated; null when it has no seated version. */
export function emoteClip(emote: Emote, seated: boolean): string | null {
  return seated ? SEATED_EMOTE[emote] ?? null : emote;
}
/** How long an emote lasts (played once; very short clips are played twice). */
export function emoteSeconds(emote: Emote, seated: boolean): number {
  const clip = emoteClip(emote, seated);
  const s = clip ? SECONDS.get(clip) ?? 2 : 0;
  return Math.min(6, s < 1 ? s * 3 : s < 1.5 ? s * 2 : s);
}

/** A chair you can sit in: where you sit, which way you face, where you stand up to. */
export type Seat = { id: string; part: string; x: number; z: number; facing: number; kind: "desk" | "chair"; out: Point };

const SEAT_PARTS: Record<string, Seat["kind"]> = {
  "seating.task-chair-black": "desk",
  "seating.task-chair-grey": "desk",
  "seating.executive-chair": "desk",
  "seating.conference-chair": "chair",
  "seating.visitor-chair": "chair",
};

function buildSeats(): Seat[] {
  const seats: Seat[] = [];
  const reached = OFFICE_WALK.reachableFrom(WORLD.spawn);
  for (const f of FURNITURE) {
    const kind = SEAT_PARTS[f.part];
    if (!kind || f.y !== 0) continue;
    // A chair's rotY turns its front; at 0 it faces +z, which is where a person faces too.
    const facing = (f.rotY * Math.PI) / 180;
    // Stand up behind the chair if that is open floor joined to the office, else to a side.
    const off = (a: number, d: number) => ({ x: f.x - Math.sin(facing + a) * d, z: f.z - Math.cos(facing + a) * d });
    const tries = [off(0, 0.75), off(Math.PI / 2, 0.75), off(-Math.PI / 2, 0.75), off(0, 1.1), off(Math.PI, 0.75)];
    let out: Point | null = null;
    for (const t of tries) {
      const p = OFFICE_WALK.nearestWalkable(t, 0.5);
      if (p && reached(p)) { out = p; break; }
    }
    if (!out) continue;
    seats.push({ id: `${f.part}@${f.x.toFixed(2)},${f.z.toFixed(2)}`, part: f.part, x: f.x, z: f.z, facing, kind, out });
  }
  return seats;
}

let seatList: { version: number; seats: Seat[] } | null = null;
/** Every seat in the office (built on first use, again after a layout change). */
export function seats(): readonly Seat[] {
  if (!seatList || seatList.version !== layoutVersion()) seatList = { version: layoutVersion(), seats: buildSeats() };
  return seatList.seats;
}
export function seatById(id: string): Seat | undefined {
  return seats().find((s) => s.id === id);
}
/** How near you must stand to sit down. */
export const SIT_REACH = 1.6;
/** The nearest seat within `reach` of a point, skipping taken ones. */
export function seatNear(p: Point, reach = SIT_REACH, taken: ReadonlySet<string> = new Set()): Seat | null {
  let best: Seat | null = null;
  let bestD = reach;
  for (const s of seats()) {
    if (taken.has(s.id)) continue;
    const d = Math.hypot(s.x - p.x, s.z - p.z);
    if (d <= bestD) { best = s; bestD = d; }
  }
  return best;
}

/** Drinks are had in kitchens (the tea point and the café). */
export function canDrinkAt(p: Point): boolean {
  return zoneAt(p.x, p.z)?.type === "kitchen";
}

/**
 * The clip and playback rate for what a person is doing. Emotes win, then the seated and drink
 * actions, then walking (at the speed they move, so feet do not slide), then idle.
 */
export function clipFor(body: BodyInfo, pose: string, speed: number, action: string, emote: string, talking = false): { clip: string; rate: number } {
  const seated = SEATED.has(action);
  if (emote && (EMOTES as readonly string[]).includes(emote)) {
    const clip = emoteClip(emote as Emote, seated);
    if (clip) return { clip, rate: 1 };
  }
  if (action === "type") return { clip: talking ? "sit_talk" : "type", rate: 1 };
  if (action === "sit") return { clip: talking ? "sit_talk" : "sit_idle", rate: 1 };
  if (action === "drink") return { clip: "drink", rate: 1 };
  if (pose === "walk" || pose === "jog") {
    const clip = pose === "jog" ? "jog" : body.build === "f" ? "walk_f" : "walk_m";
    const natural = PEOPLE.metresPerSecond[clip] ?? 1;
    return { clip, rate: speed > 0 ? Math.min(2, Math.max(0.5, speed / natural)) : 1 };
  }
  return { clip: talking ? "talk" : "idle", rate: 1 };
}

/** Idle variations, played now and then by someone standing still for a while. */
export const IDLE_VARIANTS = ["idle_shift", "look_around", "think", "idle_happy", "idle_bored"] as const;
