import { TICK_DT } from "../net/index.js";
import { OFFICE_WALK, WalkMap, type Point } from "../world/index.js";
import { PERSON_GAP, keepApart } from "./apart.js";

export * from "./apart.js";

/**
 * The one movement function the server (authority) and the client (prediction) both run, at fixed
 * `TICK_DT` steps (ARCHITECTURE.md 12.1). It is deterministic: the same player and inputs always
 * give the same result, so prediction and authority agree and reconciliation stays invisible.
 *
 * While an activity (desk seat, counter) runs, the activity code moves the player instead
 * (`advanceActivity` in `people/activity.ts`): the server does not call this for them.
 */

export const WALK_SPEED = 2.3; // m/s
const WAYPOINT_REACH = 0.06; // m; within this a waypoint counts as reached, if the way on is clear from there
const ON_IT = 1e-3; // m
/** Held up for this long in a narrow place, people turn their shoulders and pass this near, for as long as it takes. */
const HELD_UP = 0.7, PASSING = 1.5; // s
const SHOULDERS = 0.3; // m

/** Poses plain movement can set; activities set the rest. */
export type SimPose = "stand" | "walk";

export type SimPlayer = {
  x: number;
  z: number;
  facing: number; // radians, 0 = +z
  pose: SimPose;
  speed: number; // m/s, measured over the last step
  route: Point[]; // remaining waypoints of a `move_target`, [] when none
  /** Seconds somebody on a route has got no further because of others; below 0, seconds left to slip past them. */
  held?: number;
};

/** A fresh player standing at a spawn point. */
export function spawnPlayer(at: Point, facing = 0): SimPlayer {
  return { x: at.x, z: at.z, facing, pose: "stand", speed: 0, route: [] };
}

/** The latest input for a player: held keys, a floor click, an explicit stop, or nothing new. */
export type StepInput =
  | { kind: "intent"; dx: number; dz: number }
  | { kind: "target"; x: number; z: number }
  | { kind: "stop" };

/**
 * Move a player by one fixed step. A new intent replaces any route; a new target plans one with
 * `findPath` (an unwalkable or unreachable target leaves the player standing: the server rejects
 * such moves before calling this); with no input the player keeps following their route, if any.
 * Movement goes through `WalkMap.step`, so walls, glass and furniture are never crossed, and the
 * speed never exceeds walking speed.
 */
export function stepPlayer(
  p: SimPlayer,
  input: StepInput | null,
  dt: number = TICK_DT,
  walk: WalkMap = OFFICE_WALK,
  /** Other people, kept `PERSON_GAP` away (keepApart); the player itself is not among them. */
  others: readonly Point[] = [],
): void {
  if (input?.kind === "stop") {
    p.route = [];
    p.pose = "stand";
    p.speed = 0;
    return;
  }
  if (input?.kind === "intent") {
    p.route = [];
    // clamped: the socket schema only allows -1 | 0 | 1, but the sim does not trust its caller
    const dx = Math.max(-1, Math.min(1, input.dx));
    const dz = Math.max(-1, Math.min(1, input.dz));
    if (dx === 0 && dz === 0) {
      p.pose = "stand";
      p.speed = 0;
      return;
    }
    const len = Math.hypot(dx, dz);
    moveBy(p, { x: dx / len, z: dz / len }, dt, WALK_SPEED, walk, others);
    if (p.speed < 0.15) {
      p.pose = "stand"; // pressed into a wall: not moving
    } else {
      p.pose = "walk";
    }
    return;
  }
  if (input?.kind === "target") {
    p.route = walk.findPath(p, input);
    if (!p.route.length) {
      p.pose = "stand";
      p.speed = 0;
    }
  }
  if (!p.route.length) {
    if (!input) {
      p.pose = "stand";
      p.speed = 0;
    }
    return;
  }
  for (;;) {
    const left = p.route.length ? Math.hypot(p.route[0].x - p.x, p.route[0].z - p.z) : Infinity;
    if (left > WAYPOINT_REACH || (left > ON_IT && !(p.route.length > 1 && walk.segmentClear(p, p.route[1])))) break;
    const at = p.route.shift()!; // reached: aim at the next waypoint this same step
    // exactly there: the way on may run right along a wall, where a rounding error is in the wall
    if (left <= ON_IT) [p.x, p.z] = [at.x, at.z];
  }
  if (!p.route.length) {
    p.pose = "stand";
    p.speed = 0;
    return;
  }
  const toWaypoint = Math.hypot(p.route[0].x - p.x, p.route[0].z - p.z);
  const dir = { x: (p.route[0].x - p.x) / toWaypoint, z: (p.route[0].z - p.z) / toWaypoint };
  const held = p.held ?? 0;
  const kept = moveBy(p, dir, Math.min(dt, toWaypoint / WALK_SPEED), WALK_SPEED, walk, others, held < 0 ? SHOULDERS : PERSON_GAP); // stop on the waypoint
  p.pose = p.speed < 0.15 ? "stand" : "walk";
  p.held = held < 0 ? Math.min(0, held + dt) : p.speed > WALK_SPEED / 4 ? 0 : held + dt;
  if (p.held > HELD_UP) p.held = -PASSING;
  if (!kept) findAgain(p, walk, others);
}

/**
 * Somebody has pushed `p` off the line to their next waypoint. If a wall or a table is in between
 * now, they would press against it for good: the way is planned again from here. Where somebody
 * stands on the waypoint, near it is near enough.
 */
function findAgain(p: SimPlayer, walk: WalkMap, others: readonly Point[]): void {
  const next = p.route[0], goal = p.route[p.route.length - 1];
  const taken = (at: Point) => others.some((o) => Math.hypot(o.x - at.x, o.z - at.z) < PERSON_GAP + WAYPOINT_REACH);
  if (Math.hypot(next.x - p.x, next.z - p.z) < PERSON_GAP + 0.15 && taken(next)) {
    if (next === goal) p.route = [];
    else if (walk.segmentClear(p, p.route[1])) p.route.shift();
    return;
  }
  if (!walk.isWalkable(p.x, p.z) || walk.segmentClear(p, next)) return;
  const again = walk.findPath(p, goal);
  if (again.length) p.route = again;
}

/** One step in a direction. Whether it went where it was meant to: nobody and nothing in the way. */
function moveBy(p: SimPlayer, dir: Point, dt: number, speed: number, walk: WalkMap, others: readonly Point[], gap = PERSON_GAP): boolean {
  const before = { x: p.x, z: p.z };
  const next = keepApart(before, walk.step(before, dir, dt, speed), others, walk, gap);
  const moved = Math.hypot(next.x - before.x, next.z - before.z);
  p.x = next.x;
  p.z = next.z;
  if (moved > 1e-9) p.facing = Math.atan2(next.x - before.x, next.z - before.z);
  p.speed = dt > 0 ? moved / dt : 0;
  return Math.hypot(next.x - before.x - dir.x * speed * dt, next.z - before.z - dir.z * speed * dt) < 1e-6;
}
