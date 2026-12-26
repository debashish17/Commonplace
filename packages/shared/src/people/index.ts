import manifest from "./bodies.generated.json";

/**
 * The office's people: Mixamo characters and moves baked by apps/web/scripts/people/bake.mjs
 * (roadmap M2, owner decision 2026-12-23). The manifest is generated; this module types it and
 * picks a body for each person. No three.js here: the server bundles this package.
 */

export type BodyRole = "top" | "bottom" | "shoes" | "accent" | "fixed";
export interface BodyInfo {
  id: string;
  name: string;
  /** "f" or "m": picks the walk. */
  build: string;
  /** Metres, standing in the bind pose. */
  height: number;
  /** Metres from the floor to the hips in the bind pose; the moves' hips track is scaled by it. */
  hipsHeight: number;
  /** Metres from the floor to the underside of the hips in the seated moves. */
  seat: number;
  /** Metres from the floor to the lowest their fingers get in the typing move. */
  keys: number;
  /** Seated, at the hips and at each joint of the spine: metres from the bone to the front, and half the width. */
  trunk: number[][];
  url: string;
  tris: number;
  bytes: number;
  meshes: { name: string; role: string; tris: number }[];
}
export interface MoveSet {
  set: string;
  url: string;
  bytes: number;
  clips: { name: string; seconds: number }[];
}
export interface PeopleManifest {
  schemaVersion: number;
  bodies: BodyInfo[];
  moves: MoveSet[];
  /** How fast each travelling move covers ground at normal speed (m/s). */
  metresPerSecond: Record<string, number>;
  /** Metres from standing to the seat when sitting down. */
  standToSeat: number;
  /** The hips' height of the skeleton the moves were made on. */
  movesHipsHeight: number;
}

export const PEOPLE: PeopleManifest = manifest;
export const BODIES: readonly BodyInfo[] = PEOPLE.bodies;
/** The moves every visitor loads with the office; the rest load when first needed. */
export const CORE_MOVES: MoveSet = PEOPLE.moves.find((m) => m.set === "core") ?? PEOPLE.moves[0];

/** A stable body for a person (by id) until people can choose their own. */
export function bodyFor(personId: string): BodyInfo {
  let h = 2166136261;
  for (let i = 0; i < personId.length; i++) h = Math.imul(h ^ personId.charCodeAt(i), 16777619) >>> 0;
  return BODIES[h % BODIES.length];
}

/** The walk that suits a body. */
export function walkFor(body: BodyInfo): "walk_f" | "walk_m" {
  return body.build === "f" ? "walk_f" : "walk_m";
}

/** How much a person's hips travel against the moves' skeleton. */
export function hipsScale(body: BodyInfo): number {
  return body.hipsHeight / PEOPLE.movesHipsHeight;
}

/**
 * The move and its playback rate for a pose and ground speed: travelling moves play at the
 * speed the person actually moves, so feet do not slide (clamped so a crawl still steps).
 */
export function moveFor(body: BodyInfo, pose: string, speed: number): { clip: string; rate: number } {
  if (pose === "walk") {
    const clip = walkFor(body);
    const natural = PEOPLE.metresPerSecond[clip] ?? 1;
    const rate = speed > 0 ? Math.min(2, Math.max(0.5, speed / natural)) : 1;
    return { clip, rate };
  }
  return { clip: "idle", rate: 1 };
}
