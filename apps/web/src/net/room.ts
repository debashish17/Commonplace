import { Client, getStateCallbacks, type Room } from "@colyseus/sdk";
import { create } from "zustand";
import {
  CLIENT_MESSAGE,
  PROTOCOL_VERSION,
  type Axis,
  type Pose,
  type PlayerView,
} from "@office/shared";
import { ArrivalPacer, SnapshotBuffer } from "./interp";

/**
 * The office room connection (M0): join with a display name, mirror players into a store,
 * and keep one snapshot buffer per remote person. Movement goes out through `send`.
 */

export type NetStatus = "idle" | "connecting" | "online" | "offline";

type NetState = {
  status: NetStatus;
  error: string | null;
  selfId: string | null;
  /** Everyone as last synced, by session id (the local player included). */
  players: Record<string, PlayerView>;
};

export const useNet = create<NetState>(() => ({ status: "idle", error: null, selfId: null, players: {} }));

/** Remote people's interpolation buffers, outside React so frames never re-render it. */
export const buffers = new Map<string, { buf: SnapshotBuffer; pacer: ArrivalPacer }>();

let room: Room | null = null;
/** The join in flight, so a second call (React dev double-mount) never joins twice. */
let joining: Promise<void> | null = null;

export const serverUrl = (): string =>
  (import.meta.env.VITE_SERVER_URL as string | undefined) ?? "http://localhost:2567";

type RawPlayer = PlayerView;

function view(raw: RawPlayer): PlayerView {
  return {
    id: raw.id,
    name: raw.name,
    x: raw.x,
    z: raw.z,
    facing: raw.facing,
    pose: raw.pose as Pose,
    speed: raw.speed,
    lastSeq: raw.lastSeq,
  };
}

export function connect(displayName: string): Promise<void> {
  if (room) return Promise.resolve();
  joining ??= join(displayName).finally(() => {
    joining = null;
  });
  return joining;
}

async function join(displayName: string): Promise<void> {
  useNet.setState({ status: "connecting", error: null });
  try {
    const joined = await new Client(serverUrl()).joinOrCreate("office", {
      protocol: PROTOCOL_VERSION,
      displayName,
    });
    room = joined;
    useNet.setState({ status: "online", selfId: joined.sessionId });
    const $ = getStateCallbacks(joined);
    const state = joined.state as { players: Map<string, RawPlayer> };
    const refresh = (id: string, raw: RawPlayer) => {
      const v = view(raw);
      useNet.setState((s) => ({ players: { ...s.players, [id]: v } }));
      if (id === joined.sessionId) return;
      let entry = buffers.get(id);
      if (!entry) {
        entry = { buf: new SnapshotBuffer(), pacer: new ArrivalPacer() };
        buffers.set(id, entry);
      }
      const t = entry.pacer.stamp(performance.now());
      entry.buf.push({ t, x: v.x, z: v.z, facing: v.facing, pose: v.pose, speed: v.speed });
    };
    $(state).players.onAdd((raw: RawPlayer, id: string) => {
      refresh(id, raw);
      $(raw).onChange(() => refresh(id, raw));
    });
    $(state).players.onRemove((_raw: RawPlayer, id: string) => {
      buffers.delete(id);
      useNet.setState((s) => {
        const players = { ...s.players };
        delete players[id];
        return { players };
      });
    });
    joined.onLeave(() => {
      room = null;
      buffers.clear();
      useNet.setState({ status: "offline", selfId: null, players: {} });
    });
  } catch (err) {
    room = null;
    useNet.setState({ status: "offline", error: err instanceof Error ? err.message : "could not join" });
  }
}

export function isOnline(): boolean {
  return room !== null;
}

export const send = {
  moveIntent(seq: number, dx: Axis, dz: Axis, run: boolean): void {
    room?.send(CLIENT_MESSAGE.moveIntent, { seq, dx, dz, run });
  },
  moveTarget(seq: number, x: number, z: number): void {
    room?.send(CLIENT_MESSAGE.moveTarget, { seq, x, z });
  },
};
