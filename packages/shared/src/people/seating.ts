import { WORLD, partSize, wallPieces, type Obstacle, type Point, type World } from "../world/index.js";
import { PEOPLE } from "./index.js";

/**
 * How people sit down without going through anything: what is in front of a chair, how far it has
 * to come out before somebody can get onto it, and where chair and person are at every moment of
 * it. Everything is worked out in the seat's own frame: the origin is the chair's middle as it
 * stands in the office, z points the way the sitter looks, x to the sitter's left. No three.js: the
 * server plans the same seats, and the browser draws them (apps/web/src/office/seating.ts).
 */

export type ChairSpec = {
  /** Height of the seat, metres. */
  top: number;
  /** Where the hips go: this far in front of the chair's middle (behind it when negative). */
  hips: number;
  /** On castors it turns and rolls with its sitter; a light one is pulled out and pushed in; the rest stay put. */
  moves?: "rolls" | "slides";
  /** How near its middle somebody can pass, for the room their body takes. */
  round: number;
  /** Where a hand takes hold of it to pull it out: this far to either side of its middle, how high, how far forward. */
  hold?: { x: number; y: number; z: number };
  /** The foot rail of a stool: its height and how far forward it is. */
  rail?: { y: number; z: number };
  /** Closed below the seat, this far forward: calves and heels stay in front of it. */
  front?: number;
  /** Closed at the ends: this far from its middle, up to this height. */
  ends?: { x: number; top: number };
  /** How far people lean back in it when there is no table to lean on, radians. */
  lean?: number;
  /** Several places side by side: their offsets along the part's width. */
  places?: number[];
};

const SWIVEL: ChairSpec = { top: 0.48, hips: -0.05, moves: "rolls", round: 0.55, hold: { x: 0.14, y: 1.02, z: -0.28 } };
const ARMCHAIR: ChairSpec = { top: 0.45, hips: 0.02, round: 0.72, front: 0.38, lean: 0.3 };
const STOOL: ChairSpec = { top: 0.755, hips: 0, moves: "slides", round: 0.46, hold: { x: 0.1, y: 0.755, z: -0.12 }, rail: { y: 0.24, z: 0.18 } };
const SOFA: ChairSpec = { top: 0.44, hips: 0.06, round: 0.72, front: 0.44, lean: 0.34 };

/** Everything you can sit on. The numbers are measured on the built parts. */
export const CHAIRS: Readonly<Record<string, ChairSpec>> = {
  "seating.task-chair-black": SWIVEL,
  "seating.task-chair-grey": SWIVEL,
  "seating.executive-chair": { ...SWIVEL, hold: { x: 0.12, y: 1.23, z: -0.28 } },
  "seating.conference-chair": SWIVEL,
  "seating.visitor-chair": { top: 0.48, hips: 0.04, moves: "slides", round: 0.56, hold: { x: 0.14, y: 0.87, z: -0.18 }, lean: 0.12 },
  "seating.bar-stool-with-back": { ...STOOL, hold: { x: 0.06, y: 0.84, z: -0.15 } },
  "seating.bar-stool-backless": STOOL,
  "lounge.lounge-chair-leather": ARMCHAIR,
  "lounge.lounge-chair-fabric": ARMCHAIR,
  "lounge.accent-chair-light": { ...ARMCHAIR, moves: "slides", round: 0.7, hold: { x: 0.16, y: 0.87, z: -0.26 } },
  "lounge.sofa-2-seater": { ...SOFA, ends: { x: 0.64, top: 0.61 }, places: [-0.33, 0.33] },
  "lounge.high-back-sofa": { ...SOFA, round: 0.75, ends: { x: 0.69, top: 1.15 }, places: [-0.36, 0.36] },
  "lounge.3-seater-sofa": { ...SOFA, ends: { x: 0.94, top: 0.61 }, places: [-0.62, 0, 0.62] },
};

/** Tables: the height of the top and of what is under it. `round`: a disc instead of a rectangle. */
const TABLES: Readonly<Record<string, { top: number; under: number; round?: boolean; corner?: boolean }>> = {
  "workstation.bench-desk-4": { top: 0.75, under: 0.72 },
  "workstation.bench-desk-2": { top: 0.75, under: 0.72 },
  "workstation.standard-desk": { top: 0.75, under: 0.72 },
  "workstation.l-shape-desk": { top: 0.75, under: 0.72, corner: true },
  "meeting.conference-table-10": { top: 0.74, under: 0.7 },
  "meeting.rectangular-table-6": { top: 0.74, under: 0.7 },
  "meeting.round-table-4": { top: 0.74, under: 0.7, round: true },
  "meeting.round-table-6": { top: 0.74, under: 0.7, round: true },
  "meeting.standing-table": { top: 1.05, under: 1.01 },
  "kitchen.counter-table": { top: 1.05, under: 1.01 },
  "kitchen.dining-table-4": { top: 0.74, under: 0.66 },
  "kitchen.dining-table-6": { top: 0.74, under: 0.66 },
  "lounge.round-casual-table": { top: 0.74, under: 0.7, round: true },
  "lounge.round-coffee-table": { top: 0.42, under: 0.39, round: true },
  "lounge.rectangular-coffee-table": { top: 0.42, under: 0.34 },
  "lounge.side-table": { top: 0.52, under: 0.49, round: true },
};

/** What is in front of a seat. */
export type SeatTable = {
  part: string;
  top: number;
  under: number;
  /** From the chair's middle to the edge in front of the sitter. */
  edge: number;
  /** A round table's radius: its edge falls away to the sides. */
  radius?: number;
  /** From where to where it goes, to the sitter's left. */
  from: number;
  to: number;
  /** The keyboard, when there is one: the middle of its keys, to the sitter's left and forward. */
  keys?: { x: number; z: number };
};

/** How somebody gets onto a seat. */
export type Way = {
  /** The chair comes this far back from where it stands, and turns this far (to the sitter's left when positive). */
  back: number;
  turn: number;
  /** The side they go round on: 1 for the sitter's left. */
  side: 1 | -1;
  /** Where the chair is when they sit down in it: past it, they draw it in behind them. */
  sit: number;
  /** Where the chair is while somebody sits in it: this far back (forward when negative). */
  work: number;
  /** Along the front of the seat they walk this much further off it than where they turn and sit down: midway between it and the table. */
  aside: number;
  /** Where such a seat ends on the side they come round: to the sitter's left when positive. */
  end: number;
};

/** What the planner knows of a seat. */
export type SeatPlace = { part: string; x: number; z: number; facing: number; out: Point };

const turned = (dx: number, dz: number, facing: number): Point => ({
  x: dx * Math.cos(facing) - dz * Math.sin(facing),
  z: dx * Math.sin(facing) + dz * Math.cos(facing),
});
/** A floor point in the seat's own frame, and back again. */
export const intoSeat = (s: { x: number; z: number; facing: number }, p: Point): Point => turned(p.x - s.x, p.z - s.z, s.facing);
export const outOfSeat = (s: { x: number; z: number; facing: number }, p: Point): Point => {
  const w = turned(p.x, p.z, -s.facing);
  return { x: s.x + w.x, z: s.z + w.z };
};

type Box = { x0: number; x1: number; z0: number; z1: number };
/** A placed rectangle in the seat's own frame (everything stands at quarter turns). */
function boxIn(s: SeatPlace, o: Obstacle): Box {
  const a = intoSeat(s, { x: o.x, z: o.z });
  const b = intoSeat(s, { x: o.x + o.w, z: o.z + o.d });
  return { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), z0: Math.min(a.z, b.z), z1: Math.max(a.z, b.z) };
}
const near = (a: Point, b: Point, d: number) => Math.abs(a.x - b.x) < d && Math.abs(a.z - b.z) < d;

function areaOf(f: { part: string; x: number; z: number; rotY: number }): Obstacle | null {
  const size = partSize(f.part);
  if (!size) return null;
  const [w, d] = f.rotY % 180 === 0 ? size : [size[1], size[0]];
  return { id: f.part, x: f.x - w / 2, z: f.z - d / 2, w, d };
}

/** The rectangles a table's top covers: one, or two for a desk round a corner. */
function topsOf(f: { part: string; x: number; z: number; rotY: number }): Obstacle[] {
  const area = areaOf(f);
  if (!area) return [];
  if (!TABLES[f.part]?.corner) return [area];
  // the front half all along, and the return on the +x side of the back half
  const half = (dx: number, dz: number, w: number, d: number): Obstacle => {
    const at = turned(dx, dz, -(f.rotY * Math.PI) / 180);
    const [ww, dd] = f.rotY % 180 === 0 ? [w, d] : [d, w];
    return { id: f.part, x: f.x + at.x - ww / 2, z: f.z + at.z - dd / 2, w: ww, d: dd };
  };
  const [w, d] = partSize(f.part)!;
  return [half(0, d / 4, w, d / 2), half(w / 4, -d / 4, w / 2, d / 2)];
}

const REACH = 0.9;   // metres: a table further off is not this chair's

/** The table in front of a seat, if one is within reach. */
export function tableAt(s: SeatPlace, world: World = WORLD): SeatTable | null {
  let best: SeatTable | null = null;
  for (const f of world.furniture) {
    const t = TABLES[f.part];
    if (!t || f.y !== 0 || Math.hypot(f.x - s.x, f.z - s.z) > 3) continue;
    const found = (edge: number, from: number, to: number, radius?: number) => {
      if (edge > 0 && edge < REACH && (!best || edge < best.edge)) best = { part: f.part, top: t.top, under: t.under, edge, from, to, ...(radius ? { radius } : {}) };
    };
    if (t.round) {
      const c = intoSeat(s, f), r = partSize(f.part)![0] / 2;
      if (Math.abs(c.x) < r * 0.6) found(c.z - Math.sqrt(r * r - c.x * c.x), c.x - r, c.x + r, r);
    } else for (const o of topsOf(f)) {
      const b = boxIn(s, o);
      if (b.x0 < 0.05 && b.x1 > -0.05 && b.z1 > 0) found(b.z0, b.x0, b.x1);
    }
  }
  const table = best as SeatTable | null;
  if (!table) return null;
  for (const d of world.desktops) {
    // the keys' middle is a little left of the mat's (Desktops.tsx), and people face the keyboard
    const at = intoSeat(s, d);
    const faces = Math.cos(s.facing - (d.rotY * Math.PI) / 180) < -0.9;
    if (faces && Math.abs(at.x) < 0.2 && at.z > table.edge && at.z < table.edge + 0.5) table.keys = { x: at.x + 0.05, z: at.z };
  }
  return table;
}

/** Is this table one to put your hands on, rather than a low one in front of a sofa? */
export const handsOn = (chair: ChairSpec, table: SeatTable | null): table is SeatTable => table !== null && table.top - chair.top > 0.2 && table.top - chair.top < 0.45;

/** Hips to the edge of the table, sitting at it. */
const AT_TABLE = 0.275;

/** Metres from standing in front of a seat to sitting on it (the hips' travel), for a body's scale. */
export const stepBack = (scale = 1): number => PEOPLE.standToSeat * scale;

const smooth = (t: number): number => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Sitting down runs from 0 to 3: up to 1 the person comes round while the chair is pulled out and
 * turned to them, up to 2 they sit down in it, up to 3 it turns and rolls with them to its place.
 * Getting up runs back from 3 to 0. Up to 1 it is the walk that counts, not the turn at its end.
 */
export function chairAt(way: Way, u: number): { z: number; turn: number } {
  if (u <= 1) {
    const out = smooth((u - 0.08) / (way.sit < way.back ? 0.42 : way.turn ? 0.75 : 0.55));   // out before they step in front of it
    return { z: -mix(way.back * out, way.sit, way.sit < way.back ? smooth((u - PAST) / (1 - PAST)) : 0), turn: way.turn * out };
  }
  const s = u - 2;
  if (s <= 0) return { z: -way.sit, turn: way.turn };
  return { z: -mix(way.sit, way.work, smooth((s - 0.15) / 0.85)), turn: way.turn * (1 - smooth(s / 0.7)) };
}
/** Of the way in, by when they are past a chair that they then draw in behind them. */
const PAST = 0.68;

/** Angles from the sitter's forward towards their left, taken the way round that passes behind the chair. */
function roundTheBack(from: number, to: number, side: 1 | -1): number {
  const full = 2 * Math.PI;
  let a = Math.atan2(Math.sin(from), Math.cos(from));
  if (side > 0) { if (a < Math.min(0, to)) a += full; } else if (a > Math.max(0, to)) a -= full;
  return a;
}

/** How far along a path with its corners rounded off, `k` from 0 to 1. */
function along(path: Point[], k: number): Point {
  const legs = path.slice(1).map((q, i) => Math.hypot(q.x - path[i].x, q.z - path[i].z));
  const length = legs.reduce((a, b) => a + b, 0), s = k * length;
  const at = (d: number): Point => {
    let i = 0;
    while (i < legs.length - 1 && d > legs[i]) d -= legs[i++];
    const f = legs[i] ? Math.min(1, d / legs[i]) : 1;
    return { x: mix(path[i].x, path[i + 1].x, f), z: mix(path[i].z, path[i + 1].z, f) };
  };
  const w = Math.min(0.18, s, length - s), [a, b, c] = [at(s - w), at(s), at(s + w)];
  return { x: (a.x + b.x + c.x) / 3, z: (a.z + b.z + c.z) / 3 };
}

/**
 * Where somebody is on their way from `from` to standing in front of the pulled-out chair, `t` from
 * 0 to 1: round the chair, never through it. In the seat's frame, like `from`. `aside`: how much
 * further off its front they are (see Way).
 */
export function walkRound(chair: ChairSpec, way: Way, from: Point, t: number, step = stepBack(), aside = way.aside): Point {
  const k = smooth(t / (way.sit < way.back ? PAST : 1));
  const stand = chair.hips + step + aside;
  if (!chair.moves) {
    // past the end of it, forward, and along its front
    const front = { x: 0, z: stand }, past = way.end + way.side * 0.27;
    const x = from.z > stand - aside - 0.1 || from.x * way.side > past * way.side ? from.x : past;
    return along([from, { x, z: Math.min(from.z, front.z) }, { x, z: front.z }, front], k);
  }
  const c = chairAt(way, t);
  const angle = mix(roundTheBack(Math.atan2(from.x, from.z), way.turn, way.side), way.turn, k);
  const off = Math.abs(angle - way.turn);
  const least = mix(stand, Math.max(chair.round, stand), smooth(off / 0.7));
  // up to it at once, to pull it out, and round it from there
  const r = mix(Math.hypot(from.x, from.z), least, smooth(t / 0.22));
  return { x: Math.sin(angle) * r, z: c.z + Math.cos(angle) * r };
}

// ---------------------------------------------------------------- finding the way

type Disc = { x: number; z: number; r: number };
/** How deep a disc is inside a rectangle (0 when it is clear of it). */
function overlap(b: Box, d: Disc): number {
  const dx = Math.max(b.x0 - d.x, 0, d.x - b.x1), dz = Math.max(b.z0 - d.z, 0, d.z - b.z1);
  if (dx > 0 || dz > 0) return Math.max(0, d.r - Math.hypot(dx, dz));
  return d.r + Math.min(d.x - b.x0, b.x1 - d.x, d.z - b.z0, b.z1 - d.z);
}
const apart = (a: Disc, b: Disc) => Math.max(0, a.r + b.r - Math.hypot(a.x - b.x, a.z - b.z));

/** Somebody standing at `p` looking towards `turn`: trunk, shoulders, toes. */
function standing(p: Point, turn: number): Disc[] {
  const f = { x: Math.sin(turn), z: Math.cos(turn) }, l = { x: Math.cos(turn), z: -Math.sin(turn) };
  return [
    { x: p.x, z: p.z, r: 0.14 },
    ...[-1, 1].flatMap((s) => [
      { x: p.x + l.x * s * 0.17, z: p.z + l.z * s * 0.17, r: 0.09 },
      { x: p.x + f.x * 0.17 + l.x * s * 0.1, z: p.z + f.z * 0.17 + l.z * s * 0.1, r: 0.06 },
    ]),
  ];
}
/** The knees and toes of somebody sitting with their hips at `p`. */
function legs(p: Point, turn: number): Disc[] {
  const f = { x: Math.sin(turn), z: Math.cos(turn) }, l = { x: Math.cos(turn), z: -Math.sin(turn) };
  return [-1, 1].flatMap((s) => [0.42, 0.58].map((d) => ({ x: p.x + f.x * d + l.x * s * 0.12, z: p.z + f.z * d + l.z * s * 0.12, r: 0.06 })));
}

/** Everything standing round a seat, as the planner sees it. `own`: what it is part of, when that stays put. */
type Around = { boxes: Box[]; chairs: Disc[]; tops: Box[]; discs: Disc[]; own?: Box };

function aroundOf(s: SeatPlace, world: World): Around {
  const out: Around = { boxes: [], chairs: [], tops: [], discs: [] };
  for (const f of world.furniture) {
    if (f.y !== 0 || f.part.startsWith("lounge.rug-") || Math.hypot(f.x - s.x, f.z - s.z) > 3.2) continue;
    const spec = CHAIRS[f.part];
    const area = areaOf(f);
    if (!area) continue;
    if (spec && f.part === s.part && near(f, s, spec.places ? 0.75 : 0.02)) {
      if (!spec.moves) out.own = boxIn(s, area);
      continue;
    }
    const at = intoSeat(s, f);
    if (TABLES[f.part]?.round) out.discs.push({ ...at, r: area.w / 2 });
    else if (TABLES[f.part]) out.tops.push(...topsOf(f).map((o) => boxIn(s, o)));
    else if (spec?.moves === "rolls") out.chairs.push({ ...at, r: 0.33 });
    else out.boxes.push(boxIn(s, area));
  }
  const walls = world.walls.flatMap(wallPieces);
  walls.push({ id: "window", x: world.window.x, z: world.window.from, w: 0.1, d: world.window.to - world.window.from });
  for (const w of walls) {
    const b = boxIn(s, w);
    if (b.x0 < 2 && b.x1 > -2 && b.z0 < 2 && b.z1 > -2) out.boxes.push(b);
  }
  return out;
}

const deepest = (discs: Disc[], a: Around, tables: boolean): number => {
  let worst = 0;
  for (const d of discs) {
    for (const b of a.boxes) worst = Math.max(worst, overlap(b, d));
    for (const c of a.chairs) worst = Math.max(worst, apart(d, c));
    if (tables) {
      for (const b of a.tops) worst = Math.max(worst, overlap(b, d));
      for (const c of a.discs) worst = Math.max(worst, apart(d, c));
    }
  }
  return worst;
};

/** How deep, at worst, somebody or their chair would go into something on this way (metres). */
export function squeeze(s: SeatPlace, chair: ChairSpec, way: Way, world: World = WORLD, around = aroundOf(s, world)): number {
  let worst = 0;
  const from = intoSeat(s, s.out);
  const N = 12;
  for (let i = 1; i <= N; i += 1) {
    const t = i / N;
    const p = walkRound(chair, way, from, t, undefined, i === N ? 0 : way.aside), q = walkRound(chair, way, from, t - 0.04);
    const facing = i === N ? way.turn : Math.atan2(p.x - q.x, p.z - q.z);
    // somebody squeezing past turns their shoulders: on the way only the trunk counts
    worst = Math.max(worst, deepest(i === N ? standing(p, facing) : [{ ...p, r: 0.14 }], around, true));
    // their legs need more than that beside a table
    if (i < N) worst = Math.max(worst, deepest([{ ...p, r: 0.19 }], { boxes: [], chairs: [], tops: around.tops, discs: around.discs }, true));
    if (chair.moves) worst = Math.max(worst, deepest([{ x: 0, z: chairAt(way, t).z, r: chair.moves === "rolls" ? 0.33 : 0.24 }], around, false));
    if (around.own && i < N) worst = Math.max(worst, overlap(around.own, { ...p, r: 0.1 }));
  }
  for (let i = 0; i <= N; i += 1) {
    const c = chairAt(way, 2 + i / N);
    const hips = { x: Math.sin(c.turn) * chair.hips, z: c.z + Math.cos(c.turn) * chair.hips };
    worst = Math.max(worst, deepest(legs(hips, c.turn), around, false));   // under the table is where legs go
  }
  return worst;
}

const HALF_TURN = Math.PI / 2;

/** The best way onto a seat: the shortest one with room for it. */
export function wayTo(s: SeatPlace, table: SeatTable | null, world: World = WORLD): Way {
  const chair = CHAIRS[s.part];
  const work = chair.moves && handsOn(chair, table) ? Math.min(0.12, Math.max(-0.08, AT_TABLE - (table.edge - chair.hips))) : 0;
  const outSide: 1 | -1 = intoSeat(s, s.out).x >= 0 ? 1 : -1;
  const around = aroundOf(s, world);
  const outs = table ? [0.42, 0.5, 0.58, 0.66, 0.74, 0.82, 0.9, 0.98] : [0, 0.1];
  // straight back, there has to be room to stand between the chair and the table
  const sit = outs.find((o) => deepest(standing({ x: 0, z: chair.hips + stepBack() - o }, 0), around, true) < 0.01) ?? 0.98;
  const midway = (sit: number) => Math.min(0.12, Math.max(0, ((chair.front ?? 0.26) + (table?.edge ?? 1) + sit) / 2 - chair.hips - stepBack()));
  const ways: Way[] = [];
  for (const side of [outSide, -outSide as 1 | -1]) {
    const end = around.own ? (side > 0 ? around.own.x1 : around.own.x0) : 0;
    const add = (back: number, turn: number, sit: number) => ways.push({ back, turn, side, sit, work, aside: turn ? 0 : midway(sit), end });
    if (!chair.moves) add(0, 0, 0);
    if (chair.moves === "rolls") for (const back of [0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.28, 0.2, 0.1]) add(back, side * HALF_TURN, back);
    if (chair.moves) for (const back of outs) if (back >= sit) add(back, 0, sit);
  }
  let best = ways[0], least = Infinity;
  for (const way of ways) {
    const tight = squeeze(s, chair, way, world, around);
    // turned, a chair needs to come out by about a third of a metre to leave the desk some room
    const far = chair.moves ? (way.turn === 0 ? way.back : Math.abs(way.back - 0.35) - 0.2) : round(chair, way, intoSeat(s, s.out)).length;
    const cost = Math.max(0, tight - 0.01) * 20 + far;
    if (cost < least - 1e-6) { best = way; least = cost; }
  }
  return best;
}

// ---------------------------------------------------------------- how long it takes

const WALK_IN = 1.3, WALK_OFF = 1.8;    // m/s round the chair
/** The way from `from` to the front of the pulled-out chair: metres, and how far they have to turn there, radians. */
function round(chair: ChairSpec, way: Way, from: Point): { length: number; turn: number } {
  let length = 0, heading = way.turn;
  let p = walkRound(chair, way, from, 0);
  for (let i = 1; i <= 10; i += 1) {
    const q = walkRound(chair, way, from, i / 10), d = Math.hypot(q.x - p.x, q.z - p.z);
    if (d > 0.01) heading = Math.atan2(q.x - p.x, q.z - p.z);
    length += d;
    p = q;
  }
  const off = heading - way.turn;
  return { length, turn: Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) };
}
/** Seconds for walking round, turning to sit down, sitting down, and to the table with the chair (see chairAt). */
export function sitSeconds(chair: ChairSpec, way: Way, from: Point): { walk: number; turn: number; down: number; roll: number } {
  const { length, turn } = round(chair, way, from);
  return { walk: Math.min(2.4, Math.max(0.3, length / WALK_IN)), turn: 0.12 + Math.min(0.4, turn * 0.25), down: 1.3, roll: chair.moves ? 0.6 + 0.6 * (way.sit - way.work) : 0.4 };
}
/** The same for getting up, back to `to`: whoever walks off needs no time to turn. */
export function riseSeconds(chair: ChairSpec, way: Way, to: Point): { walk: number; down: number; roll: number } {
  return { walk: Math.min(1.4, Math.max(0.35, round(chair, way, to).length / WALK_OFF)), down: 0.85, roll: chair.moves ? 0.32 + 0.3 * (way.sit - way.work) : 0.12 };
}
