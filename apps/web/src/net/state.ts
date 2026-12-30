import { create } from "zustand";
import { zoneDisplayName, type CallRequest, type CallRing, type CallToken, type CallView, type ChatMessage, type Knock, type Notice, type PlayerView, type RoomAccess, type RoomPass } from "@office/shared";

/** What this browser knows of the office room. `net/room.ts` keeps it in step; views only read it. */

/** "reconnecting": the connection dropped and may still come back to the same place. */
export type NetStatus = "idle" | "connecting" | "online" | "reconnecting" | "offline";
/** Why you are out when joining again by itself will not help. */
export type Ended = "removed" | "updated" | "elsewhere";
/** `action`: where the notice leads, as a button in it. */
export type NoticeItem = Notice & { id: number; action?: { label: string; go: () => void } };
/** Someone here, without where they stand: lists and menus need not redraw as people walk. */
export type Person = Pick<PlayerView, "id" | "userId" | "name" | "status" | "role" | "callId">;

export type NetState = {
  status: NetStatus;
  /** True from losing the connection until being back in. */
  lost: boolean;
  ended: Ended | null;
  selfId: string | null;
  /** Everyone as last synced, by session id (the local player included). Changes with every step taken. */
  players: Record<string, PlayerView>;
  /** The same people, changing only when who they are or what they do changes. */
  people: Record<string, Person>;
  calls: Record<string, CallView>;
  /** The rooms you may enter; null before the office has said. */
  pass: RoomPass | null;
  /** M8: what Ada is doing: desk | walking | meeting. */
  adaActivity: string;
  /** The demo office's computer-run colleagues: who they are (where they are: extrasSnap, net/room.ts). */
  extras: { id: string; name: string; body: string }[];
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
  /** Messages by channel, once its past has loaded. */
  chat: Record<string, ChatMessage[]>;
  unread: Record<string, number>;
};

export const useNet = create<NetState>(() => ({
  status: "idle",
  lost: false,
  ended: null,
  selfId: null,
  players: {},
  people: {},
  calls: {},
  pass: null,
  adaActivity: "desk",
  extras: [],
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

/** What a room is called: after the client it was given to, if you may go in, else its own name. */
export const roomName = (zoneId: string): string => useNet.getState().pass?.roomNames?.[zoneId] ?? zoneDisplayName(zoneId);

const PERSON: readonly (keyof Person)[] = ["id", "userId", "name", "status", "role", "callId"];

/** `people` with `p` in it: the same object when nothing a list shows has changed. */
export function withPerson(people: Record<string, Person>, p: PlayerView): Record<string, Person> {
  const had = people[p.id];
  if (had && PERSON.every((k) => had[k] === p[k])) return people;
  const { id, userId, name, status, role, callId } = p;
  return { ...people, [id]: { id, userId, name, status, role, callId } };
}

/** Messages of a channel, oldest first, each once: what was kept, and what arrived meanwhile. */
export function mergeMessages(kept: readonly ChatMessage[], live: readonly ChatMessage[]): ChatMessage[] {
  const ids = new Set(kept.map((m) => m.id));
  return [...kept, ...live.filter((m) => !ids.has(m.id))].sort((a, b) => a.at - b.at).slice(-200);
}

type Given = { zoneId: string; clientId: string | null; projectId: string | null };
/** The rooms that are not whose they were: their chat is another client's now. */
export function changedHands(before: readonly Given[], now: readonly Given[]): string[] {
  const whose = (rooms: readonly Given[], zone: string) => {
    const r = rooms.find((x) => x.zoneId === zone);
    return r ? `${r.clientId} ${r.projectId}` : "";
  };
  return [...new Set([...before, ...now].map((r) => r.zoneId))].filter((z) => whose(before, z) !== whose(now, z));
}

let noticeSeq = 0;
const putAway = (id: number) => useNet.setState((s) => ({ notices: s.notices.filter((n) => n.id !== id) }));
export function notify(text: string, seconds = 6, action?: { label: string; go: () => void }): void {
  const id = (noticeSeq += 1);
  const item: NoticeItem = { id, text, ...(action && { action: { label: action.label, go: () => { putAway(id); action.go(); } } }) };
  useNet.setState((s) => ({ notices: [...s.notices, item].slice(-4) }));
  // Counted in steps: while a slow computer is stuck (a new layout), nobody can read it, and no time passes.
  let left = seconds * 4;
  const timer = setInterval(() => {
    left -= 1;
    if (left > 0) return;
    clearInterval(timer);
    putAway(id);
  }, 250);
}

/** You as the others see you, or undefined before joining. */
export function selfView(s: NetState = useNet.getState()): Person | undefined {
  return s.selfId ? s.people[s.selfId] : undefined;
}

/** The call you are in, if any. */
export function myCall(s: NetState = useNet.getState()): CallView | undefined {
  const me = selfView(s);
  return me?.callId ? s.calls[me.callId] : undefined;
}

/** Everyone here once, also when somebody has two windows open; you are left out. */
export function othersHere(s: Pick<NetState, "people" | "selfId">): Person[] {
  const mine = s.selfId ? s.people[s.selfId]?.userId : undefined;
  const seen = new Set<string>();
  return Object.values(s.people).filter((p) => {
    if (p.id === s.selfId || p.userId === mine || seen.has(p.userId)) return false;
    seen.add(p.userId);
    return true;
  });
}
