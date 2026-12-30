import { Client, getStateCallbacks, type Room } from "@colyseus/sdk";
import {
  CLIENT_MESSAGE,
  CLOSE_ELSEWHERE,
  CLOSE_REMOVED,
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
  type RoomPass,
  type Status,
  type TranscriptLineOut,
} from "@office/shared";
import { ArrivalPacer, SnapshotBuffer } from "./interp";
import { serverUrl } from "./server";
import { mergeMessages, notify, useNet, withPerson, type Ended } from "./state";

export * from "./state";

/**
 * The office room connection: join, mirror people, calls and room doors into the store
 * (`net/state.ts`), collect rings, knocks, requests, notices and chat, and keep one snapshot
 * buffer per remote person. Everything sent goes through `send`. `net/stay.ts` keeps you in.
 */

/** Remote people's interpolation buffers, outside React so frames never re-render it. */
export const buffers = new Map<string, { buf: SnapshotBuffer; pacer: ArrivalPacer }>();

let room: Room | null = null;
/** The join in flight, so a second call (React dev double-mount) never joins twice. */
let joining: Promise<void> | null = null;
/** The channel on screen: while the page is too, its messages count as read. */
let viewing: string | null = null;
/** Channels whose past was asked for on this connection. */
const loaded = new Set<string>();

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
type RawAda = { x: number; z: number; facing: number; speed: number; zoneId: string; activity: string; seat: string };
/** Ada's latest synced spot (M8): read every frame by the scene, not through React. */
export const adaSnap: RawAda = { x: 0, z: 0, facing: 0, speed: 0, zoneId: "", activity: "desk", seat: "" };

/** One of the demo office's colleagues, as synced. */
export type RawExtra = { id: string; name: string; body: string; x: number; z: number; facing: number; speed: number; activity: string; seat: string };
/** Their latest synced spots, by id: read every frame by the scene. */
export const extrasSnap = new Map<string, RawExtra>();

function syncExtras(state: RawState): void {
  const seen = new Set<string>();
  state.extras?.forEach((e, id) => {
    seen.add(id);
    extrasSnap.set(id, { id: e.id, name: e.name, body: e.body, x: e.x, z: e.z, facing: e.facing, speed: e.speed, activity: e.activity, seat: e.seat ?? "" });
  });
  for (const id of extrasSnap.keys()) if (!seen.has(id)) extrasSnap.delete(id);
  const known = useNet.getState().extras;
  if (known.length !== extrasSnap.size || known.some((e) => !extrasSnap.has(e.id))) {
    useNet.setState({ extras: [...extrasSnap.values()].map(({ id, name, body }) => ({ id, name, body })) });
  }
}

type RawState = {
  ada?: RawAda;
  extras?: Map<string, RawExtra>;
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

/** Join as a signed-in person (their access token and user id) or, in development, by name. */
export type JoinAs = { accessToken: string; userId: string } | { displayName: string };

export function connect(as: JoinAs): Promise<void> {
  if (room) return Promise.resolve();
  joining ??= join(as).finally(() => {
    joining = null;
  });
  return joining;
}

/** Out of the office at once: it does not hold your place, as it does when a connection drops. */
export async function leaveOffice(): Promise<void> {
  await room?.leave();
}

/** What the server's refusal means for trying again. */
function endedBy(message: string): Ended | null {
  if (message.includes("protocol_mismatch")) return "updated";
  return message.includes("not a member") ? "removed" : null;
}

async function join(as: JoinAs): Promise<void> {
  useNet.setState({ status: "connecting", ended: null });
  let joined: Room;
  try {
    const options = "accessToken" in as
      ? { protocol: PROTOCOL_VERSION, accessToken: as.accessToken }
      : { protocol: PROTOCOL_VERSION, displayName: as.displayName, userId: browserUserId() };
    joinedAs = "accessToken" in as ? as.userId : null;
    joined = await new Client(serverUrl()).joinOrCreate("office", options);
  } catch (err) {
    useNet.setState({ status: "offline", lost: true, ended: endedBy(err instanceof Error ? err.message : "") });
    return;
  }
  room = joined;
  useNet.setState({ status: "online", lost: false, selfId: joined.sessionId, unread: {} });
  listen(joined);
  catchUp();
}

/** In, or back in: ask for what was said and changed while nothing could reach this page. */
function catchUp(): void {
  loaded.clear();
  send.arrived();
  if (viewing) viewChannel(viewing);
}

function listen(joined: Room): void {
  const $ = getStateCallbacks(joined);
  const state = joined.state as RawState;
  const refresh = (id: string, raw: RawPlayer) => {
    const v = playerView(raw);
    useNet.setState((s) => ({ players: { ...s.players, [id]: v }, people: withPerson(s.people, v) }));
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
      const people = { ...s.people };
      delete players[id];
      delete people[id];
      return {
        players,
        people,
        rings: s.rings.filter((r) => r.fromSession !== id),
        knocks: s.knocks.filter((k) => k.sessionId !== id),
      };
    });
  });
  joined.onStateChange(() => {
    syncCallsAndDoors(state);
    const a = state.ada;
    if (a) {
      Object.assign(adaSnap, { x: a.x, z: a.z, facing: a.facing, speed: a.speed, zoneId: a.zoneId, activity: a.activity, seat: a.seat ?? "" });
      if (useNet.getState().adaActivity !== a.activity) useNet.setState({ adaActivity: a.activity });
    }
    syncExtras(state);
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
  joined.onMessage(SERVER_MESSAGE.recordsChanged, () => {
    for (const listener of recordListeners) listener();
  });
  for (const type of [SERVER_MESSAGE.caption, SERVER_MESSAGE.meetingSaved, SERVER_MESSAGE.brainChanged]) {
    joined.onMessage(type, (m: unknown) => {
      for (const listener of messageListeners) listener(type, m);
    });
  }
  joined.onMessage(SERVER_MESSAGE.pass, (m: RoomPass) => useNet.setState({ pass: m }));
  joined.onMessage(SERVER_MESSAGE.chat, (m: ChatMessage) => {
    const read = reading(m.channel);
    useNet.setState((s) => ({
      chat: { ...s.chat, [m.channel]: mergeMessages(s.chat[m.channel] ?? [], [m]) },
      unread: read || m.fromUserId === browserUserId() ? s.unread : { ...s.unread, [m.channel]: (s.unread[m.channel] ?? 0) + 1 },
    }));
    if (read) seenSoon(m.channel);
  });
  joined.onMessage(SERVER_MESSAGE.chatHistory, (m: { channel: string; messages: ChatMessage[] }) =>
    useNet.setState((s) => ({ chat: { ...s.chat, [m.channel]: mergeMessages(m.messages, s.chat[m.channel] ?? []) } })),
  );
  joined.onMessage(SERVER_MESSAGE.chatUnread, (m: Record<string, number>) => {
    const unread = { ...m };
    if (viewing && reading(viewing)) delete unread[viewing];
    useNet.setState({ unread });
  });
  // A dropped connection comes back by itself for RECONNECT_SECONDS; after that the room is left.
  joined.onDrop(() => useNet.setState({ status: "reconnecting", lost: true }));
  joined.onReconnect(() => {
    useNet.setState({ status: "online", lost: false });
    catchUp();
  });
  joined.onLeave((code) => {
    room = null;
    buffers.clear();
    useNet.setState({
      status: "offline", lost: true, ended: code === CLOSE_REMOVED ? "removed" : code === CLOSE_ELSEWHERE ? "elsewhere" : null,
      selfId: null, players: {}, people: {}, calls: {}, rings: [], knocks: [], token: null,
    });
  });
}

const onScreen = () => typeof document === "undefined" || !document.hidden;
/** Whether somebody is looking at this channel now. */
const reading = (channel: string) => channel === viewing && onScreen();

let seenTimer: ReturnType<typeof setTimeout> | null = null;
/** Tell the office you have read up to here, once a run of messages settles. */
function seenSoon(channel: string): void {
  if (seenTimer) clearTimeout(seenTimer);
  seenTimer = setTimeout(() => send.chatSeen(channel), 600);
}

/** Mark a channel as the one on screen: load its past once and count it as read. */
export function viewChannel(channel: string | null): void {
  viewing = channel;
  if (!channel || !room) return;
  if (!loaded.has(channel)) {
    loaded.add(channel);
    send.chatHistory(channel);
  }
  if (!onScreen()) return;
  useNet.setState((s) => (s.unread[channel] ? { unread: { ...s.unread, [channel]: 0 } } : s));
  seenSoon(channel);
}

/** Let go of a channel's messages, and ask again if it is on screen: its room was given to somebody else. */
export function forgetChannel(channel: string): void {
  loaded.delete(channel);
  useNet.setState((s) => {
    const chat = { ...s.chat };
    delete chat[channel];
    return { chat };
  });
  if (viewing === channel) viewChannel(channel);
}

// Back at this window: what arrived in the open channel meanwhile is read now.
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (viewing && onScreen()) viewChannel(viewing); });

/** Called when someone else, or Ada, changed records (M4); the records views reload. */
export const recordListeners = new Set<() => void>();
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
  moveIntent: (seq: number, dx: Axis, dz: Axis) => out(CLIENT_MESSAGE.moveIntent, { seq, dx, dz }),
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
  chatSeen: (channel: string) => out(CLIENT_MESSAGE.chatSeen, { channel }),
  dismissRequest: (fromUserId: string) => out(CLIENT_MESSAGE.requestDismiss, { fromUserId }),
  /** Listening now: send call requests, the rooms open to you, and what was said while you were away. */
  arrived: () => out(CLIENT_MESSAGE.requestsGet),
  onScreen: () => out(CLIENT_MESSAGE.onScreen),
  /** Sound for a call where everybody else is scripted. */
  media: (callId: string) => out(CLIENT_MESSAGE.callMedia, { callId }),
  recordsChanged: (clientId: string) => out(CLIENT_MESSAGE.recordsChanged, { clientId }),
  transcriptLine: (line: TranscriptLineOut) => out(CLIENT_MESSAGE.transcriptLine, line),
  /** M9 */
  sit: (seatId: string) => out(CLIENT_MESSAGE.sit, { seatId }),
  stand: () => out(CLIENT_MESSAGE.stand),
  emote: (emote: Emote) => out(CLIENT_MESSAGE.emote, { emote }),
  look: (look: Look) => out(CLIENT_MESSAGE.lookSet, { look }),
  office: (m: OfficeSet) => out(CLIENT_MESSAGE.officeSet, m),
};
