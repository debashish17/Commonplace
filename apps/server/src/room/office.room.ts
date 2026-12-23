import { Room, type Client } from "@colyseus/core";
import {
  CLIENT_MESSAGE,
  JoinOptions,
  MOVE_RATE_PER_SECOND,
  MoveIntent,
  MoveTarget,
  OFFICE_WALK,
  PROTOCOL_VERSION,
  RECONNECT_SECONDS,
  TICK_DT,
  WORLD,
  inTheWay,
  stepPlayer,
  type Point,
  type SimPlayer,
} from "@office/shared";
import { FixedStep } from "./fixedStep.js";
import { InputQueue } from "./inputs.js";
import { OfficeState, PlayerState } from "./schema.js";

/** How often the room checks the wall clock for due ticks; FixedStep turns it into 20 Hz. */
const TICK_POLL_MS = 5;

type Session = {
  route: Point[];
  inputs: InputQueue<SimPlayer>;
  moveHits: number[];
};

/**
 * The office: server-authoritative movement at a fixed tick (M0). Clients send held keys
 * (`move_intent`) or floor clicks (`move_target`); the room steps everyone with the shared
 * `stepPlayer` and sends one patch per batch of ticks, so each snapshot is the state of the tick
 * that set its `lastSeq` (the client reconciles against it). Calls, chat and status arrive in M1.
 */
export class OfficeRoom extends Room<{ state: OfficeState }> {
  private readonly sessions = new Map<string, Session>();
  private readonly steps = new FixedStep(TICK_DT * 1000);
  private lastPoll = 0;

  override onCreate(): void {
    this.setState(new OfficeState());
    this.patchRate = null;
    this.lastPoll = performance.now();
    this.setSimulationInterval(() => this.poll(), TICK_POLL_MS);
    this.onMessage(CLIENT_MESSAGE.moveIntent, (client, message) => this.onMoveIntent(client, message));
    this.onMessage(CLIENT_MESSAGE.moveTarget, (client, message) => this.onMoveTarget(client, message));
  }

  override onJoin(client: Client, options: unknown): void {
    const parsed = JoinOptions.safeParse(options);
    if (!parsed.success) throw new Error("invalid_message: bad join options");
    if (parsed.data.protocol !== PROTOCOL_VERSION) {
      throw new Error(`protocol_mismatch: expected ${PROTOCOL_VERSION}`);
    }
    const at = this.freeSpawn();
    const player = new PlayerState();
    player.id = client.sessionId;
    player.name = parsed.data.displayName;
    player.x = at.x;
    player.z = at.z;
    this.state.players.set(client.sessionId, player);
    this.sessions.set(client.sessionId, { route: [], inputs: new InputQueue<SimPlayer>(), moveHits: [] });
  }

  override async onDrop(client: Client): Promise<void> {
    try {
      await this.allowReconnection(client, RECONNECT_SECONDS);
    } catch {
      // The window expired; onLeave removes the player.
    }
  }

  override onLeave(client: Client): void {
    this.state.players.delete(client.sessionId);
    this.sessions.delete(client.sessionId);
  }

  private onMoveIntent(client: Client, message: unknown): void {
    const session = this.sessions.get(client.sessionId);
    const parsed = MoveIntent.safeParse(message);
    if (!session || !parsed.success || !this.withinRate(session)) return;
    const { seq, dx, dz, run } = parsed.data;
    session.inputs.push({ input: { kind: "intent", dx, dz, run }, seq });
  }

  private onMoveTarget(client: Client, message: unknown): void {
    const session = this.sessions.get(client.sessionId);
    const parsed = MoveTarget.safeParse(message);
    if (!session || !parsed.success || !this.withinRate(session)) return;
    if (!OFFICE_WALK.isWalkable(parsed.data.x, parsed.data.z)) return;
    const { seq, x, z } = parsed.data;
    session.inputs.push({ input: { kind: "target", x, z }, seq });
  }

  /** At most MOVE_RATE_PER_SECOND movement messages in any second; extras are dropped. */
  private withinRate(session: Session): boolean {
    const now = Date.now();
    session.moveHits = session.moveHits.filter((t) => now - t < 1000);
    if (session.moveHits.length >= MOVE_RATE_PER_SECOND) return false;
    session.moveHits.push(now);
    return true;
  }

  /** Run the ticks the wall clock says are due, then send their patch. */
  private poll(): void {
    const now = performance.now();
    const due = this.steps.advance(now - this.lastPoll);
    this.lastPoll = now;
    for (let i = 0; i < due; i += 1) this.tick();
    if (due > 0) this.broadcastPatch();
  }

  /** One fixed step for everyone. Exposed for tests. */
  tick(): void {
    for (const [id, player] of this.state.players.entries()) {
      const session = this.sessions.get(id);
      if (session) this.stepOne(player, session, this.othersThan(id));
    }
  }

  private stepOne(player: PlayerState, session: Session, others: readonly Point[]): void {
    const sim: SimPlayer = {
      x: player.x,
      z: player.z,
      facing: player.facing,
      pose: player.pose,
      speed: player.speed,
      route: session.route,
    };
    const move = session.inputs.next({ ...sim, route: [...sim.route] });
    if (move.kind === "ack") {
      player.lastSeq = move.seq;
      return;
    }
    if (move.kind === "apply") {
      if (move.restore) Object.assign(sim, move.restore, { route: [...move.restore.route] });
      stepPlayer(sim, move.input, TICK_DT, OFFICE_WALK, others);
      player.lastSeq = move.seq;
    } else {
      stepPlayer(sim, move.kind === "hold" ? move.input : null, TICK_DT, OFFICE_WALK, others);
    }
    player.x = sim.x;
    player.z = sim.z;
    player.facing = sim.facing;
    player.pose = sim.pose;
    player.speed = sim.speed;
    session.route = sim.route;
  }

  private othersThan(id: string): Point[] {
    const others: Point[] = [];
    for (const [otherId, p] of this.state.players.entries()) {
      if (otherId !== id && inTheWay(p.pose)) others.push({ x: p.x, z: p.z });
    }
    return others;
  }

  /** The spawn, or the nearest walkable point beside it nobody stands on. */
  private freeSpawn(): Point {
    const taken = (p: Point) =>
      [...this.state.players.values()].some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 0.6);
    const spawn = { x: WORLD.spawn.x, z: WORLD.spawn.z };
    if (!taken(spawn)) return spawn;
    for (let ring = 1; ring <= 6; ring += 1) {
      for (let k = 0; k < 8 * ring; k += 1) {
        const a = (k / (8 * ring)) * Math.PI * 2;
        const p = { x: spawn.x + Math.cos(a) * 0.7 * ring, z: spawn.z + Math.sin(a) * 0.7 * ring };
        if (OFFICE_WALK.isWalkable(p.x, p.z) && !taken(p)) return p;
      }
    }
    return spawn;
  }
}
