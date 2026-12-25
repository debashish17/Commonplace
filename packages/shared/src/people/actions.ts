import { z } from "zod";
import { OFFICE_WALK, WORLD, layoutOf, layoutVersion, zoneAt, type LayoutId, type Point, type WalkMap, type World } from "../world/index.js";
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
export type Seat = {
  id: string; part: string; x: number; z: number; facing: number; kind: "desk" | "chair"; out: Point;
  /** Metres the body is raised while seated (M11: bar stools sit higher than a chair). */
  lift: number;
};

/**
 * Everything you can sit on (M11: every chair, stool and sofa). `places`: x offsets along the
 * part's width (sofas seat two or three); `lift`: seat height above a desk chair's.
 */
const SEAT_PARTS: Record<string, { kind: Seat["kind"]; places?: number[]; lift?: number }> = {
  "seating.task-chair-black": { kind: "desk" },
  "seating.task-chair-grey": { kind: "desk" },
  "seating.executive-chair": { kind: "desk" },
  "seating.conference-chair": { kind: "chair" },
  "seating.visitor-chair": { kind: "chair" },
  "seating.bar-stool-with-back": { kind: "chair", lift: 0.26 },
  "seating.bar-stool-backless": { kind: "chair", lift: 0.24 },
  "lounge.lounge-chair-leather": { kind: "chair", lift: -0.04 },
  "lounge.lounge-chair-fabric": { kind: "chair", lift: -0.04 },
  "lounge.accent-chair-light": { kind: "chair", lift: -0.04 },
  "lounge.sofa-2-seater": { kind: "chair", places: [-0.38, 0.38], lift: -0.04 },
  "lounge.high-back-sofa": { kind: "chair", places: [-0.38, 0.38], lift: -0.02 },
  "lounge.3-seater-sofa": { kind: "chair", places: [-0.68, 0, 0.68], lift: -0.04 },
};

function buildSeats(world: World, walk: WalkMap): Seat[] {
  const seats: Seat[] = [];
  const reached = walk.reachableFrom(world.spawn);
  for (const f of world.furniture) {
    const spec = SEAT_PARTS[f.part];
    if (!spec || f.y !== 0) continue;
    // A chair's rotY turns its front; at 0 it faces +z, which is where a person faces too.
    const facing = (f.rotY * Math.PI) / 180;
    const places = spec.places ?? [0];
    for (const [i, dx] of places.entries()) {
    // a place along the part's width: local +x turned by the part
    const px = f.x + Math.cos(facing) * dx, pz = f.z - Math.sin(facing) * dx;
    // Stand up behind the chair if that is open floor joined to the office, else to a side.
    const off = (a: number, d: number) => ({ x: px - Math.sin(facing + a) * d, z: pz - Math.cos(facing + a) * d });
    // behind first, then the sides, then anywhere round it (M11: tight rooms left some chairs out)
    const behind = [0, Math.PI / 2, -Math.PI / 2, Math.PI / 4, -Math.PI / 4, Math.PI, (3 * Math.PI) / 4, (-3 * Math.PI) / 4];
    // sofas and armchairs: you get up forwards, not over the back
    const angles = f.part.startsWith("lounge.") ? [...behind].reverse() : behind;
    const tries = [0.75, 1.0, 1.3].flatMap((d) => angles.map((a) => off(a, d)));
    let out: Point | null = null;
    for (const t of tries) {
      const p = walk.nearestWalkable(t, 0.5);
      // within reach, or clicking the chair would walk you there and then refuse to sit
      if (p && reached(p) && Math.hypot(p.x - px, p.z - pz) < SIT_REACH - 0.05) { out = p; break; }
    }
    if (!out) continue;
    const id = `${f.part}@${f.x.toFixed(2)},${f.z.toFixed(2)}${places.length > 1 ? `#${i + 1}` : ""}`;
    seats.push({ id, part: f.part, x: px, z: pz, facing, kind: spec.kind, out, lift: spec.lift ?? 0 });
    }
  }
  return seats;
}

let seatList: { version: number; seats: Seat[] } | null = null;
/** Every seat in the office (built on first use, again after a layout change). */
export function seats(): readonly Seat[] {
  if (!seatList || seatList.version !== layoutVersion()) seatList = { version: layoutVersion(), seats: buildSeats(WORLD, OFFICE_WALK) };
  return seatList.seats;
}
let seatIndex: { list: readonly Seat[]; byId: Map<string, Seat> } | null = null;
export function seatById(id: string): Seat | undefined {
  const list = seats();
  if (seatIndex?.list !== list) seatIndex = { list, byId: new Map(list.map((s) => [s.id, s])) };
  return seatIndex.byId.get(id);
}
/** What moving about in one layout needs: where you can walk and sit, and where you come in. */
export type Floor = { walk: WalkMap; spawn: Point; seats: readonly Seat[]; seat: (id: string) => Seat | undefined };
const floors = new Map<LayoutId, Floor>();
/** A layout's floor, apart from the current one (see `layoutOf`): the server has one per office. */
export function floorOf(id: LayoutId): Floor {
  let floor = floors.get(id);
  if (!floor) {
    const { world, walk } = layoutOf(id);
    const seats = buildSeats(world, walk);
    const byId = new Map(seats.map((s) => [s.id, s]));
    floor = { walk, spawn: { x: world.spawn.x, z: world.spawn.z }, seats, seat: (seatId) => byId.get(seatId) };
    floors.set(id, floor);
  }
  return floor;
}
/** How high a seated body is raised on this seat (0 for none or unknown). */
export const seatLift = (id: string | null | undefined): number => (id ? seatById(id)?.lift ?? 0 : 0);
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
