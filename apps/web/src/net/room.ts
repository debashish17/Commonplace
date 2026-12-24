import { Client, getStateCallbacks, type Room } from "@colyseus/sdk";
import { create } from "zustand";
import {
  CLIENT_MESSAGE,
  OFFICE_CHANNEL,
  PROTOCOL_VERSION,
  SERVER_MESSAGE,
  type Axis,
  type Emote,
  type Look,
  type OfficeSet,
  officeLayout,
  setOfficeLayout,
  type CallRequest,
  type CallRing,
  type CallToken,
  type CallView,
  type ChatMessage,
  type Knock,
  type Notice,
  type PlayerView,
  type Pose,
  type Privacy,
  type Role,
  type RoomAccess,
  type Status,
} from "@office/shared";
import { ArrivalPacer, SnapshotBuffer } from "./interp";

/**
 * The office room connection: join with a display name and this browser's id, mirror people,
 * calls and room doors into a store, collect rings, knocks, requests, notices and chat, and keep
 * one snapshot buffer per remote person. Everything sent goes through `send`.
 */

export type NetStatus = "idle" | "connecting" | "online" | "offline";
export type NoticeItem = Notice & { id: number };

type NetState = {
  status: NetStatus;
  error: string | null;
  selfId: string | null;
  /** Everyone as last synced, by session id (the local player included). */
  players: Record<string, PlayerView>;
  calls: Record<string, CallView>;
  /** M8: what Ada is doing: desk | walking | meeting. */
  adaActivity: string;
  /** M10: the office's layout preset and theme. */
  layout: string;
  theme: string;
  access: Record<string, RoomAccess>;
  rings: CallRing[];
  knocks: Knock[];
  requests: CallRequest[];
  notices: NoticeItem[];
  /** Media access for the call you are in (null url: media is off on this server). */
  token: CallToken | null;
  chat: Record<string, ChatMessage[]>;
  unread: Record<string, number>;
};

export const useNet = create<NetState>(() => ({
  status: "idle",
  error: null,
  selfId: null,
  players: {},
  calls: {},
  adaActivity: "desk",
  layout: "clusters",
  theme: "daylight",
  access: {},
  rings: [],
  knocks: [],
  requests: [],
  notices: [],
  token: null,
  chat: {},
  unread: {},
}));

/** Remote people's interpolation buffers, outside React so frames never re-render it. */
export const buffers = new Map<string, { buf: SnapshotBuffer; pacer: ArrivalPacer }>();

let room: Room | null = null;
/** The join in flight, so a second call (React dev double-mount) never joins twice. */
let joining: Promise<void> | null = null;
/** The channel on screen: its messages never count as unread. */
let viewing: string | null = null;
let noticeSeq = 0;

export const serverUrl = (): string =>
  (import.meta.env.VITE_SERVER_URL as string | undefined) ?? "http://localhost:2567";

const USER_KEY = "commonplace.userId";

/** Who you joined as: the signed-in account (M3), or this browser's stable id for dev name joins. */
let joinedAs: string | null = null;

/** Your user id: DMs and call requests follow it. */
export function browserUserId(): string {
  if (joinedAs) return joinedAs;
  let id = localStorage.getItem(USER_KEY);
  if (!id || !/^[a-zA-Z0-9_-]{8,64}$/.test(id)) {
    id = `u_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
    localStorage.setItem(USER_KEY, id);
  }
  return id;
}

type RawPlayer = PlayerView;
type RawCall = Omit<CallView, "members"> & { members: Iterable<string> };
/** Fields are undefined until the first full state arrives. */
type RawAda = { x: number; z: number; facing: number; speed: number; zoneId: string; activity: string };
/** Ada's latest synced spot (M8): read every frame by the scene, not through React. */
export const adaSnap: RawAda = { x: 0, z: 0, facing: 0, speed: 0, zoneId: "", activity: "desk" };

type RawState = {
  ada?: RawAda;
  players: Map<string, RawPlayer>;
  calls?: Map<string, RawCall>;
  access?: Map<string, string>;
  layout?: string;
  theme?: string;
};

function playerView(raw: RawPlayer): PlayerView {
  return {
    id: raw.id,
    userId: raw.userId,
    name: raw.name,
    x: raw.x,
    z: raw.z,
    facing: raw.facing,
    pose: raw.pose as Pose,
    speed: raw.speed,
    lastSeq: raw.lastSeq,
    status: raw.status as Status,
    role: raw.role as Role,
    callId: raw.callId,
    action: raw.action ?? "",
    seat: raw.seat ?? "",
    emote: raw.emote ?? "",
    look: raw.look ?? "",
  };
}

/** Calls and doors are few: rebuilt from the state after every patch. */
function syncCallsAndDoors(state: RawState): void {
  const calls: Record<string, CallView> = {};
  state.calls?.forEach((c, id) => {
    calls[id] = { id: c.id, kind: c.kind, privacy: c.privacy, place: c.place, members: [...c.members], startedBy: c.startedBy };
  });
  const access: Record<string, RoomAccess> = {};
  state.access?.forEach((value, zoneId) => {
    access[zoneId] = value as RoomAccess;
  });
  const prev = useNet.getState();
  if (JSON.stringify(prev.calls) !== JSON.stringify(calls)) useNet.setState({ calls });
  if (JSON.stringify(prev.access) !== JSON.stringify(access)) useNet.setState({ access });
}

export function notify(text: string): void {
  const id = (noticeSeq += 1);
  useNet.setState((s) => ({ notices: [...s.notices, { id, text }].slice(-4) }));
  setTimeout(() => useNet.setState((s) => ({ notices: s.notices.filter((n) => n.id !== id) })), 6000);
}

/** Join as a signed-in person (their access token and user id) or, in development, by name. */
export type JoinAs = { accessToken: string; userId: string } | { displayName: string };

export function connect(as: JoinAs): Promise<void> {
  if (room) return Promise.resolve();
  joining ??= join(as).finally(() => {
    joining = null;
  });
  return joining;
}

async function join(as: JoinAs): Promise<void> {
  useNet.setState({ status: "connecting", error: null });
  let joined: Room;
  try {
    const options = "accessToken" in as
      ? { protocol: PROTOCOL_VERSION, accessToken: as.accessToken }
      : { protocol: PROTOCOL_VERSION, displayName: as.displayName, userId: browserUserId() };
    joinedAs = "accessToken" in as ? as.userId : null;
    joined = await new Client(serverUrl()).joinOrCreate("office", options);
  } catch (err) {
    useNet.setState({ status: "offline", error: err instanceof Error ? err.message : "could not join" });
    return;
  }
  room = joined;
  useNet.setState({ status: "online", selfId: joined.sessionId });
  listen(joined);
  send.chatHistory(OFFICE_CHANNEL);
  send.requests();
}

function listen(joined: Room): void {
  const $ = getStateCallbacks(joined);
  const state = joined.state as RawState;
  const refresh = (id: string, raw: RawPlayer) => {
    const v = playerView(raw);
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
      return {
        players,
        rings: s.rings.filter((r) => r.fromSession !== id),
        knocks: s.knocks.filter((k) => k.sessionId !== id),
      };
    });
  });
  joined.onStateChange(() => {
    syncCallsAndDoors(state);
    const a = state.ada;
    if (a) {
      Object.assign(adaSnap, { x: a.x, z: a.z, facing: a.facing, speed: a.speed, zoneId: a.zoneId, activity: a.activity });
      if (useNet.getState().adaActivity !== a.activity) useNet.setState({ adaActivity: a.activity });
    }
    syncOffice(state.layout, state.theme);
  });
  syncCallsAndDoors(state);
  syncOffice(state.layout, state.theme);

  joined.onMessage(SERVER_MESSAGE.ring, (m: CallRing) => useNet.setState((s) => ({ rings: [...s.rings, m] })));
  joined.onMessage(SERVER_MESSAGE.ringEnded, (m: { callId: string }) =>
    useNet.setState((s) => ({ rings: s.rings.filter((r) => r.callId !== m.callId) })),
  );
  joined.onMessage(SERVER_MESSAGE.requests, (m: CallRequest[]) => useNet.setState({ requests: m }));
  joined.onMessage(SERVER_MESSAGE.knock, (m: Knock) =>
    useNet.setState((s) => ({ knocks: [...s.knocks.filter((k) => k.sessionId !== m.sessionId), m] })),
  );
  joined.onMessage(SERVER_MESSAGE.knockEnded, (m: { zoneId: string; sessionId: string }) =>
    useNet.setState((s) => ({ knocks: s.knocks.filter((k) => !(k.zoneId === m.zoneId && k.sessionId === m.sessionId)) })),
  );
  joined.onMessage(SERVER_MESSAGE.token, (m: CallToken) => useNet.setState({ token: m }));
  joined.onMessage(SERVER_MESSAGE.notice, (m: Notice) => notify(m.text));
  joined.onMessage(SERVER_MESSAGE.recordsChanged, (m: { clientId: string }) => {
    for (const listener of recordListeners) listener(m.clientId);
  });
  for (const type of [SERVER_MESSAGE.caption, SERVER_MESSAGE.meetingSaved, SERVER_MESSAGE.brainChanged]) {
    joined.onMessage(type, (m: unknown) => {
      for (const listener of messageListeners) listener(type, m);
    });
  }
  joined.onMessage(SERVER_MESSAGE.chat, (m: ChatMessage) =>
    useNet.setState((s) => ({
      chat: { ...s.chat, [m.channel]: [...(s.chat[m.channel] ?? []), m].slice(-200) },
      unread:
        m.channel === viewing || m.fromUserId === browserUserId()
          ? s.unread
          : { ...s.unread, [m.channel]: (s.unread[m.channel] ?? 0) + 1 },
    })),
  );
  joined.onMessage(SERVER_MESSAGE.chatHistory, (m: { channel: string; messages: ChatMessage[] }) =>
    useNet.setState((s) => ({ chat: { ...s.chat, [m.channel]: m.messages } })),
  );
  joined.onLeave(() => {
    room = null;
    buffers.clear();
    useNet.setState({ status: "offline", selfId: null, players: {}, calls: {}, rings: [], knocks: [], token: null });
  });
}

/** Mark a channel as the one on screen: fetch its history once and clear its unread count. */
export function viewChannel(channel: string | null): void {
  viewing = channel;
  if (!channel) return;
  if (!useNet.getState().chat[channel]) send.chatHistory(channel);
  useNet.setState((s) => (s.unread[channel] ? { unread: { ...s.unread, [channel]: 0 } } : s));
}

/** Called when someone else changed a client's records (M4); the records views reload. */
export const recordListeners = new Set<(clientId: string) => void>();
/** Other modules' server messages (M5: captions, meeting notes saved). */
export const messageListeners = new Set<(type: string, message: unknown) => void>();

export function isOnline(): boolean {
  return room !== null;
}

const out = (type: string, message: unknown = {}) => room?.send(type, message);

/** M10: follow the room's layout and theme. The shared world changes first, so the scene redraws
 * the new furniture and prediction walks round it. */
function syncOffice(layout: string | undefined, theme: string | undefined): void {
  const s = useNet.getState();
  if (layout && layout !== s.layout) {
    if (layout !== officeLayout()) setOfficeLayout(layout);
    useNet.setState({ layout: officeLayout() });
  }
  if (theme && theme !== s.theme) useNet.setState({ theme });
}

export const send = {
  moveIntent: (seq: number, dx: Axis, dz: Axis, run: boolean) => out(CLIENT_MESSAGE.moveIntent, { seq, dx, dz, run }),
  moveTarget: (seq: number, x: number, z: number) => out(CLIENT_MESSAGE.moveTarget, { seq, x, z }),
  status: (status: Status) => out(CLIENT_MESSAGE.statusSet, { status }),
  call: (to: string) => out(CLIENT_MESSAGE.callStart, { to }),
  answer: (callId: string, accept: boolean) => {
    useNet.setState((s) => ({ rings: s.rings.filter((r) => r.callId !== callId) }));
    out(CLIENT_MESSAGE.callAnswer, { callId, accept });
  },
  leave: () => out(CLIENT_MESSAGE.callLeave),
  privacy: (callId: string, privacy: Privacy) => out(CLIENT_MESSAGE.callPrivacySet, { callId, privacy }),
  joinRoom: (zoneId: string) => out(CLIENT_MESSAGE.roomJoin, { zoneId }),
  admit: (zoneId: string, sessionId: string, admit: boolean) => {
    useNet.setState((s) => ({ knocks: s.knocks.filter((k) => !(k.zoneId === zoneId && k.sessionId === sessionId)) }));
    out(CLIENT_MESSAGE.roomAdmit, { zoneId, sessionId, admit });
  },
  access: (zoneId: string, access: RoomAccess) => out(CLIENT_MESSAGE.roomAccessSet, { zoneId, access }),
  chat: (channel: string, text: string) => out(CLIENT_MESSAGE.chatSend, { channel, text }),
  chatHistory: (channel: string) => out(CLIENT_MESSAGE.chatHistory, { channel }),
  dismissRequest: (fromUserId: string) => out(CLIENT_MESSAGE.requestDismiss, { fromUserId }),
  /** Ask for your call requests (pulled after joining, so the handler is registered first). */
  requests: () => out(CLIENT_MESSAGE.requestsGet),
  recordsChanged: (clientId: string) => out(CLIENT_MESSAGE.recordsChanged, { clientId }),
  transcriptLine: (callId: string, text: string) => out(CLIENT_MESSAGE.transcriptLine, { callId, text }),
  /** M9 */
  sit: (seatId: string) => out(CLIENT_MESSAGE.sit, { seatId }),
  stand: () => out(CLIENT_MESSAGE.stand),
  drink: () => out(CLIENT_MESSAGE.drink),
  emote: (emote: Emote) => out(CLIENT_MESSAGE.emote, { emote }),
  look: (look: Look) => out(CLIENT_MESSAGE.lookSet, { look }),
  office: (m: OfficeSet) => out(CLIENT_MESSAGE.officeSet, m),
};

/** The local player's view, or undefined before joining. */
export function selfView(s: NetState = useNet.getState()): PlayerView | undefined {
  return s.selfId ? s.players[s.selfId] : undefined;
}

/** The call the local player is in, if any. */
export function myCall(s: NetState = useNet.getState()): CallView | undefined {
  const me = selfView(s);
  return me?.callId ? s.calls[me.callId] : undefined;
}
