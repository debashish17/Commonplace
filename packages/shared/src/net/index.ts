import { z } from "zod";

/**
 * The socket contract between the web client and the office room (M0: movement only).
 * Calls, chat, status and records join in later milestones (docs/rethink/ROADMAP.md).
 */

/** Bumped whenever a message shape changes; the room refuses other versions. */
export const PROTOCOL_VERSION = 1;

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

export const DISPLAY_NAME_MIN = 1;
export const DISPLAY_NAME_MAX = 40;

export const Seq = z.number().int().nonnegative();
export type Seq = z.infer<typeof Seq>;

/** One world axis of a held-key intent. */
export const Axis = z.union([z.literal(-1), z.literal(0), z.literal(1)]);
export type Axis = z.infer<typeof Axis>;

/** M0 has no sign-in (M3 adds roles and Supabase auth): a person joins with a display name. */
export const JoinOptions = z
  .object({
    protocol: z.number().int(),
    displayName: z.string().trim().min(DISPLAY_NAME_MIN).max(DISPLAY_NAME_MAX),
  })
  .strict();
export type JoinOptions = z.infer<typeof JoinOptions>;

/** Held keys on world axes, sent at `TICK_HZ` while held and once more on release. */
export const MoveIntent = z
  .object({
    seq: Seq,
    dx: Axis,
    dz: Axis,
    run: z.boolean(),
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
export const Pose = z.enum(["stand", "walk", "jog"]);
export type Pose = z.infer<typeof Pose>;

/** One person as synced; the server's Colyseus schema mirrors these fields. */
export const PlayerView = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    x: z.number().finite(),
    z: z.number().finite(),
    facing: z.number().finite(),
    pose: Pose,
    speed: z.number().finite().nonnegative(),
    lastSeq: z.number().int().nonnegative(),
  })
  .strict();
export type PlayerView = z.infer<typeof PlayerView>;

/** Message names on the wire, so neither side spells them by hand. */
export const CLIENT_MESSAGE = {
  moveIntent: "move_intent",
  moveTarget: "move_target",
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
