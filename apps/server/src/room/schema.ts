/* eslint-disable @typescript-eslint/no-unsafe-declaration-merging -- Colyseus schema pattern: the interface types the fields the decorators declare */
import { ArraySchema, MapSchema, Schema, type } from "@colyseus/schema";
import type { CallKind, Pose, Privacy, Role, Status } from "@office/shared";

/**
 * Synced room state. Field names mirror `PlayerView` and `CallView` in `@office/shared`
 * (schema.test.ts keeps them in step). Decorators are applied as calls so the file builds
 * without the decorator transform.
 */
export interface PlayerState {
  id: string;
  userId: string;
  name: string;
  x: number;
  z: number;
  facing: number;
  pose: Pose;
  speed: number;
  lastSeq: number;
  status: Status;
  role: Role;
  callId: string;
  action: string;
  seat: string;
  emote: string;
  look: string;
}
export class PlayerState extends Schema {
  constructor() {
    super();
    this.id = "";
    this.userId = "";
    this.name = "";
    this.x = 0;
    this.z = 0;
    this.facing = 0;
    this.pose = "stand";
    this.speed = 0;
    this.lastSeq = 0;
    this.status = "available";
    this.role = "member";
    this.callId = "";
    this.action = "";
    this.seat = "";
    this.emote = "";
    this.look = "";
  }
}
type("string")(PlayerState.prototype, "id");
type("string")(PlayerState.prototype, "userId");
type("string")(PlayerState.prototype, "name");
type("float32")(PlayerState.prototype, "x");
type("float32")(PlayerState.prototype, "z");
type("float32")(PlayerState.prototype, "facing");
type("string")(PlayerState.prototype, "pose");
type("float32")(PlayerState.prototype, "speed");
type("number")(PlayerState.prototype, "lastSeq");
type("string")(PlayerState.prototype, "status");
type("string")(PlayerState.prototype, "action");
type("string")(PlayerState.prototype, "seat");
type("string")(PlayerState.prototype, "emote");
type("string")(PlayerState.prototype, "look");
type("string")(PlayerState.prototype, "role");
type("string")(PlayerState.prototype, "callId");

export interface CallState {
  id: string;
  kind: CallKind;
  privacy: Privacy;
  place: string;
  members: ArraySchema<string>;
  startedBy: string;
}
export class CallState extends Schema {
  constructor() {
    super();
    this.id = "";
    this.kind = "call";
    this.privacy = "personal";
    this.place = "";
    this.members = new ArraySchema<string>();
    this.startedBy = "";
  }
}
type("string")(CallState.prototype, "id");
type("string")(CallState.prototype, "kind");
type("string")(CallState.prototype, "privacy");
type("string")(CallState.prototype, "place");
type(["string"])(CallState.prototype, "members");
type("string")(CallState.prototype, "startedBy");

export interface OfficeState {
  players: MapSchema<PlayerState>;
  calls: MapSchema<CallState>;
  /** Room zone id to its door: open | knock | locked. */
  access: MapSchema<string>;
  ada: AdaState;
  /** M10: the layout preset and theme everyone sees. */
  layout: string;
  theme: string;
  /** The demo office's computer-run colleagues (room/extras.ts); empty in a team's office. */
  extras: MapSchema<ExtraState>;
}
/** One of the demo's computer-run colleagues: no player, no record. */
export interface ExtraState {
  id: string;
  name: string;
  body: string;
  x: number;
  z: number;
  facing: number;
  speed: number;
  /** desk | break: where they are, or going. */
  activity: string;
  seat: string;
}
export class ExtraState extends Schema {
  constructor() {
    super();
    this.id = "";
    this.name = "";
    this.body = "";
    this.x = 0;
    this.z = 0;
    this.facing = 0;
    this.speed = 0;
    this.activity = "desk";
    this.seat = "";
  }
}
type("string")(ExtraState.prototype, "id");
type("string")(ExtraState.prototype, "name");
type("string")(ExtraState.prototype, "body");
type("float32")(ExtraState.prototype, "x");
type("float32")(ExtraState.prototype, "z");
type("float32")(ExtraState.prototype, "facing");
type("float32")(ExtraState.prototype, "speed");
type("string")(ExtraState.prototype, "activity");
type("string")(ExtraState.prototype, "seat");
/** Ada, the AI coworker (M8): where she is and what she is doing. */
export interface AdaState {
  x: number;
  z: number;
  facing: number;
  speed: number;
  zoneId: string;
  activity: string;
  /** The seat she is in, or "". */
  seat: string;
}
export class AdaState extends Schema {
  constructor() {
    super();
    this.x = 0;
    this.z = 0;
    this.facing = 0;
    this.speed = 0;
    this.zoneId = "";
    this.activity = "desk";
    this.seat = "";
  }
}
type("float32")(AdaState.prototype, "x");
type("float32")(AdaState.prototype, "z");
type("float32")(AdaState.prototype, "facing");
type("float32")(AdaState.prototype, "speed");
type("string")(AdaState.prototype, "zoneId");
type("string")(AdaState.prototype, "activity");
type("string")(AdaState.prototype, "seat");

export class OfficeState extends Schema {
  constructor() {
    super();
    this.ada = new AdaState();
    this.players = new MapSchema<PlayerState>();
    this.calls = new MapSchema<CallState>();
    this.access = new MapSchema<string>();
    this.extras = new MapSchema<ExtraState>();
    this.layout = "clusters";
    this.theme = "daylight";
  }
}
type("string")(OfficeState.prototype, "layout");
type("string")(OfficeState.prototype, "theme");
type({ map: PlayerState })(OfficeState.prototype, "players");
type({ map: CallState })(OfficeState.prototype, "calls");
type({ map: "string" })(OfficeState.prototype, "access");
type(AdaState)(OfficeState.prototype, "ada");
type({ map: ExtraState })(OfficeState.prototype, "extras");
