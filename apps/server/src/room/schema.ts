/* eslint-disable @typescript-eslint/no-unsafe-declaration-merging -- Colyseus schema pattern: the interface types the fields the decorators declare */
import { MapSchema, Schema, type } from "@colyseus/schema";
import type { Pose } from "@office/shared";

/**
 * Synced room state. Field names mirror `PlayerView` in `@office/shared` (schema.test.ts keeps
 * them in step). Decorators are applied as calls so the file builds without the decorator
 * transform.
 */
export interface PlayerState {
  id: string;
  name: string;
  x: number;
  z: number;
  facing: number;
  pose: Pose;
  speed: number;
  lastSeq: number;
}
export class PlayerState extends Schema {
  constructor() {
    super();
    this.id = "";
    this.name = "";
    this.x = 0;
    this.z = 0;
    this.facing = 0;
    this.pose = "stand";
    this.speed = 0;
    this.lastSeq = 0;
  }
}
type("string")(PlayerState.prototype, "id");
type("string")(PlayerState.prototype, "name");
type("float32")(PlayerState.prototype, "x");
type("float32")(PlayerState.prototype, "z");
type("float32")(PlayerState.prototype, "facing");
type("string")(PlayerState.prototype, "pose");
type("float32")(PlayerState.prototype, "speed");
type("number")(PlayerState.prototype, "lastSeq");

export interface OfficeState {
  players: MapSchema<PlayerState>;
}
export class OfficeState extends Schema {
  constructor() {
    super();
    this.players = new MapSchema<PlayerState>();
  }
}
type({ map: PlayerState })(OfficeState.prototype, "players");
