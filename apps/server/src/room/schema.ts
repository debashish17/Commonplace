/* eslint-disable @typescript-eslint/no-unsafe-declaration-merging -- each interface
 * declares exactly the fields the @type setter below provides; schema.test.ts pins the names. */
import { ArraySchema, MapSchema, Schema, type } from "@colyseus/schema";
import type { Pose, Status } from "@office/shared";

/**
 * The synced state, mirroring `PlayerView` and `NpcView` in `packages/shared/src/net` field
 * for field (`schema.test.ts` keeps the names equal). Two types do not survive the wire:
 *
 * - `activity` is always an `ActivityState`: a null child schema crashes the 5.0.42
 *   encoder, so `kind ""` means no activity (`PlayerView.activity` null).
 * - `zoneId` is a plain string because @colyseus/schema has no nullable primitive: `""`
 *   means no zone (`PlayerView.zoneId` null). The client maps both back.
 *
 * Bandwidth (V2-4A.2): the coordinate fields (`x`, `z`, `facing`, `speed`, `height`) declare
 * the `float32` wire type, not `number`. The installed encoder's `number` codec already sends
 * every value these fields take as a float32 (its 1e-4 precision gate always passes at office
 * magnitudes — measured 0 float64 cases in 400 ticks × 100 movers), but adds a marker byte per
 * changed field. `float32` writes the same 4 value bytes without the marker, so decoded values
 * are bit-identical to what clients receive today and only the per-change overhead shrinks
 * (~190 B per 100-mover patch). `lastSeq` stays `number`: it is an integer counter and the
 * adaptive integer encoding (1–3 B) is already narrower than any fixed-width float.
 *
 * Why this file looks unusual: `@type` installs its getter/setter on the prototype, and
 * the value only lands in the tracked store when an assignment reaches that setter. The
 * repo compiles with `useDefineForClassFields` (and tsx defines declared fields no matter
 * what the tsconfig says), so a declared field becomes an own data property that shadows
 * the setter: change tracking silently breaks and the encoder crashes on the first join.
 * Hence the shape below: an interface carries the types (erased, so nothing can shadow
 * anything), the `@type` calls run as plain code after each class, and the constructor
 * assigns every field through the prototype setter. Keep it that way: do not turn these
 * into decorated declarations.
 */

export interface LookState {
  body: string;
  top: string;
  accent: string;
  bottom: string;
  shoes: string;
  height: number;
}
export class LookState extends Schema {
  constructor() {
    super();
    this.body = "";
    this.top = "";
    this.accent = "";
    this.bottom = "";
    this.shoes = "";
    this.height = 0;
  }
}
type("string")(LookState.prototype, "body");
type("string")(LookState.prototype, "top");
type("string")(LookState.prototype, "accent");
type("string")(LookState.prototype, "bottom");
type("string")(LookState.prototype, "shoes");
type("float32")(LookState.prototype, "height");

export interface ActivityState {
  kind: string;
  targetId: string;
}
export class ActivityState extends Schema {
  constructor() {
    super();
    this.kind = "";
    this.targetId = "";
  }
}
type("string")(ActivityState.prototype, "kind");
type("string")(ActivityState.prototype, "targetId");

export interface PlayerState {
  id: string;
  userId: string;
  name: string;
  look: LookState;
  x: number;
  z: number;
  facing: number;
  pose: Pose;
  speed: number;
  activity: ActivityState;
  status: Status;
  zoneId: string;
  lastSeq: number;
}
export class PlayerState extends Schema {
  constructor() {
    super();
    this.id = "";
    this.userId = "";
    this.name = "";
    this.look = new LookState();
    this.x = 0;
    this.z = 0;
    this.facing = 0;
    this.pose = "stand";
    this.speed = 0;
    this.activity = new ActivityState();
    this.status = "available";
    this.zoneId = "";
    this.lastSeq = 0;
  }
}
type("string")(PlayerState.prototype, "id");
type("string")(PlayerState.prototype, "userId");
type("string")(PlayerState.prototype, "name");
type(LookState)(PlayerState.prototype, "look");
type("float32")(PlayerState.prototype, "x");
type("float32")(PlayerState.prototype, "z");
type("float32")(PlayerState.prototype, "facing");
type("string")(PlayerState.prototype, "pose");
type("float32")(PlayerState.prototype, "speed");
type(ActivityState)(PlayerState.prototype, "activity");
type("string")(PlayerState.prototype, "status");
type("string")(PlayerState.prototype, "zoneId");
type("number")(PlayerState.prototype, "lastSeq");

export interface NpcState {
  id: string;
  name: string;
  look: LookState;
  x: number;
  z: number;
  facing: number;
  pose: Pose;
  speed: number;
}
export class NpcState extends Schema {
  constructor() {
    super();
    this.id = "";
    this.name = "";
    this.look = new LookState();
    this.x = 0;
    this.z = 0;
    this.facing = 0;
    this.pose = "stand";
    this.speed = 0;
  }
}
type("string")(NpcState.prototype, "id");
type("string")(NpcState.prototype, "name");
type(LookState)(NpcState.prototype, "look");
type("float32")(NpcState.prototype, "x");
type("float32")(NpcState.prototype, "z");
type("float32")(NpcState.prototype, "facing");
type("string")(NpcState.prototype, "pose");
type("float32")(NpcState.prototype, "speed");

export interface OfficeState {
  players: MapSchema<PlayerState>;
  npcs: MapSchema<NpcState>;
  /** Seat and counter-spot ids held in the room (players' and colleagues'), sorted: clients
   * offer only free ones to sit at (a colleague's desk stays theirs while they are away). */
  taken: ArraySchema<string>;
}
export class OfficeState extends Schema {
  constructor() {
    super();
    this.players = new MapSchema<PlayerState>();
    this.npcs = new MapSchema<NpcState>();
    this.taken = new ArraySchema<string>();
  }
}
type({ map: PlayerState })(OfficeState.prototype, "players");
type({ map: NpcState })(OfficeState.prototype, "npcs");
type(["string"])(OfficeState.prototype, "taken");
