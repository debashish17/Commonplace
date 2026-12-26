import { z } from "zod";
import { OFFICE_WALK, WORLD, layoutOf, layoutVersion, type LayoutId, type Point, type WalkMap, type World } from "../world/index.js";
import { PEOPLE, type BodyInfo } from "./index.js";
import { CHAIRS, intoSeat, outOfSeat, riseSeconds, sitSeconds, stepBack, tableAt, wayTo, type SeatTable, type Way } from "./seating.js";

/**
 * What a person is doing besides walking (M9): sitting in a chair, typing at a desk, and short
 * emotes. The server decides; everyone's client plays the moves.
 */
export const ACTIONS = ["", "sit", "type"] as const;
export type Action = (typeof ACTIONS)[number];
export const SEATED: ReadonlySet<string> = new Set(["sit", "type"]);

export const EMOTES = ["wave", "clap", "laugh", "nod", "shrug", "agree"] as const;
export const Emote = z.enum(EMOTES);
export type Emote = z.infer<typeof Emote>;
export const EMOTE_LABEL: Record<Emote, string> = { wave: "Wave", clap: "Clap", laugh: "Laugh", nod: "Nod", shrug: "Shrug", agree: "Agree" };
/** Nobody has made a move for waving on a chair: it is the waving arm on somebody who sits (`seatedWave` in the browser). */
export const SIT_WAVE = "sit_wave";
/** Emotes that have a seated version; the others need you standing. */
const SEATED_EMOTE: Partial<Record<Emote, string>> = { clap: "sit_clap", laugh: "sit_laugh", agree: "sit_cheer", wave: SIT_WAVE };

const SECONDS = new Map(PEOPLE.moves.flatMap((m) => m.clips.map((c) => [c.name, c.seconds] as const)));
SECONDS.set(SIT_WAVE, SECONDS.get("wave") ?? 0.5);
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
  id: string; part: string; x: number; z: number; facing: number; out: Point;
  /** How far to the sitter's left of the part's middle this place is, on a sofa with several. */
  across: number;
  /** A desk is a place with a keyboard in front of it: people type there, and nowhere else. */
  kind: "desk" | "chair";
  /** The table in front, and how you get onto the seat without going through anything (seating.ts). */
  table: SeatTable | null; readonly way: Way;
};

function buildSeats(world: World, walk: WalkMap): Seat[] {
  const seats: Seat[] = [];
  const reached = walk.reachableFrom(world.spawn);
  for (const f of world.furniture) {
    const spec = CHAIRS[f.part];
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
    // what stays where it is, you leave forwards, not over the back
    const angles = spec.moves ? behind : [...behind].reverse();
    const tries = [0.75, 1.0, 1.3].flatMap((d) => angles.map((a) => off(a, d)));
    let out: Point | null = null;
    for (const t of tries) {
      const p = walk.nearestWalkable(t, 0.5);
      // within reach, or clicking the chair would walk you there and then refuse to sit
      if (p && reached(p) && Math.hypot(p.x - px, p.z - pz) < SIT_REACH - 0.05) { out = p; break; }
    }
    if (!out) continue;
    const id = `${f.part}@${f.x.toFixed(2)},${f.z.toFixed(2)}${places.length > 1 ? `#${i + 1}` : ""}`;
    const place = { part: f.part, x: px, z: pz, facing, out };
    const table = tableAt(place, world);
    let way: Way | null = null;   // planned when somebody first sits here: all of them together take half a second
    seats.push({ id, ...place, across: dx, kind: table?.keys ? "desk" : "chair", table, get way() { return (way ??= wayTo(place, table, world)); } });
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
/**
 * Seconds until somebody who gets up is on their feet and can walk: nobody moves before that.
 * They went to sit down `ago` seconds ago, from `from`, and may not have got far.
 */
export function onFeetIn(seat: Seat, from: Point, ago: number): number {
  const sit = sitSeconds(CHAIRS[seat.part], seat.way, intoSeat(seat, from));
  const rise = riseSeconds(CHAIRS[seat.part], seat.way, intoSeat(seat, seat.out));
  const down = ago - sit.walk - sit.turn;   // for how long they have been sitting down
  if (down <= 0) return 0;
  return down < sit.down ? (down / sit.down) * rise.down : rise.down + Math.min(1, (down - sit.down) / sit.roll) * rise.roll;
}
/** Seconds from asking for a seat, `from` there, to sitting at the table. */
export function seatedIn(seat: Seat, from: Point): number {
  const { walk, turn, down, roll } = sitSeconds(CHAIRS[seat.part], seat.way, intoSeat(seat, from));
  return walk + turn + down + roll;
}
/** Seconds from getting up, settled, to being beside the chair with it back in its place. */
export function upIn(seat: Seat): number {
  const { walk, down, roll } = riseSeconds(CHAIRS[seat.part], seat.way, intoSeat(seat, seat.out));
  return walk + down + roll;
}
/** Where people are in each other's way while they get onto a seat or off it: at the chair they have pulled out, or before the sofa. */
export function busySpot(seat: Seat): Point {
  const chair = CHAIRS[seat.part];
  return outOfSeat(seat, { x: 0, z: chair.moves ? -seat.way.back : chair.hips + stepBack() });
}
/** How far a seat may be to be offered to you. */
export const SIT_REACH = 1.6;
/** How far you may still have to walk to where a seat is got on from, to sit down: somebody may be standing there. */
export const SIT_FROM = 0.9;
/** Metres to walk from `p` to where a seat is got on from; Infinity without a way there. */
export function walkToSeat(p: Point, seat: Seat, walk: WalkMap = OFFICE_WALK): number {
  const path = walk.findPath(p, seat.out);
  if (!path.length) return Infinity;
  return path.slice(1).reduce((sum, q, i) => sum + Math.hypot(q.x - path[i].x, q.z - path[i].z), 0);
}
/** The nearest seat within `reach` of a point that is not the long way round, skipping taken ones. */
export function seatNear(p: Point, reach = SIT_REACH, taken: ReadonlySet<string> = new Set()): Seat | null {
  return seats()
    .map((seat) => ({ seat, d: Math.hypot(seat.x - p.x, seat.z - p.z) }))
    .filter(({ seat, d }) => d <= reach && !taken.has(seat.id))
    .sort((a, b) => a.d - b.d)
    .find(({ seat }) => walkToSeat(p, seat) <= 2 * SIT_REACH)?.seat ?? null;   // not one behind a glass wall
}

/**
 * The clip and playback rate for what a person is doing. Emotes win, then the seated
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
  if (pose === "walk") {
    const clip = body.build === "f" ? "walk_f" : "walk_m";
    const natural = PEOPLE.metresPerSecond[clip] ?? 1;
    return { clip, rate: speed > 0 ? Math.min(2, Math.max(0.5, speed / natural)) : 1 };
  }
  return { clip: talking ? "talk" : "idle", rate: 1 };
}

/** Idle variations, played now and then by someone standing still for a while. */
export const IDLE_VARIANTS = ["idle_shift", "look_around", "think", "idle_happy", "idle_bored"] as const;
