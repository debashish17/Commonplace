import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import type * as THREE from 'three'
import { BODIES, EMOTES, OFFICE_WALK, SIT_FROM, SIT_REACH, TICK_DT, busySpot, hipsScale, inTheWay, screenToIntent, seatById, seatNear, seats, walkToSeat, zoneAt, type Axis, type PlayerView, type Point, type Seat } from '@office/shared'
import { Predictor } from '../net/predict'
import { liveKitRoom, useMedia } from '../calls/media'
import { adaSnap, isOnline, myCall, send, useNet } from '../net/room'
import { inOffice, useApp } from '../app/store'
import { useLook } from './look'
import Person from './Person'
import { Sitter, sitters } from './seating'
import { FIRST, avatar, doing, useOfficeUi } from './state'

/**
 * The local person: WASD or arrows and floor clicks, predicted with the shared
 * `stepPlayer` at the server's tick and reconciled against each snapshot's `lastSeq`
 * (ARCHITECTURE 12.1 in the old repo; net/predict.ts). Offline it just walks locally.
 */
const KEYS: Record<string, [number, number]> = {
  KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
}

const me = {
  predictor: new Predictor({ x: avatar.x, z: avatar.z }, avatar.facing),
  acc: 0,
  heldSent: false,
  lastAcked: -1,
  selfId: null as string | null,
  /** A click waiting for the next tick. */
  click: null as Point | null,
  /** M9: the seat we are in (as the server has it), and how far onto it we are. */
  seat: '',
  sitter: new Sitter(),
  /** A seat we want to sit on, and whether we have set off for it. */
  sitOn: null as string | null,
  onTheWay: false,
  /** When we asked for it, and how often. */
  askedAt: 0,
  asked: 0,
  standing: false,   // asked the server to
  afterStand: null as Point | null,
}

/** Seats other people are in, and Ada. */
export function takenSeats(): Set<string> {
  const { players, selfId } = useNet.getState()
  const taken = new Set(Object.values(players).filter((p) => p.id !== selfId && p.seat).map((p) => p.seat))
  if (adaSnap.seat) taken.add(adaSnap.seat)
  return taken
}

/** Click on a chair (M9): get up from another one, walk up to it, and sit down on arrival. */
export function goSit(seat: Seat) {
  if (takenSeats().has(seat.id) || me.seat === seat.id) return
  me.sitOn = seat.id
  me.onTheWay = false
  me.asked = 0
  if (me.seat) standUp()
}

function standUp() {
  if (!me.standing) send.stand()
  me.standing = true
}

/** On our feet with a seat in mind: walk to where it is got on from, once, and sit down there. */
function towardsSeat(self: PlayerView) {
  const seat = me.sitOn && seatById(me.sitOn), { sim } = me.predictor
  if (!seat || takenSeats().has(seat.id) || me.asked > 5) { me.sitOn = null; return }
  if (me.click || sim.speed > 0 || sim.route.length) return
  const left = walkToSeat(sim, seat)
  if (left < 0.1 || (me.onTheWay && left <= SIT_FROM)) {
    // The server may have us a few steps behind still: it seats nobody who is not there.
    const now = performance.now()
    if (now - me.askedAt < 400 || walkToSeat(self, seat) > SIT_FROM) return
    me.askedAt = now
    me.asked++
    send.sit(seat.id)
  } else if (!me.onTheWay) {
    me.click = seat.out
    me.onTheWay = true
  } else me.sitOn = null
}

/** E (M9): stand up, or sit in the chair beside you. What it does now: */
export function eAction(): { label: string; run: () => void } | null {
  if (me.seat) return { label: 'Stand up', run: standUp }
  const seat = seatNear(avatar, SIT_REACH - 0.2, takenSeats())
  if (seat) return { label: seat.kind === 'desk' ? 'Sit at the desk' : 'Sit down', run: () => goSit(seat) }
  return null
}

/** Walk to a floor point (the nearest walkable one). */
export function walkTo(point: Point) {
  const goal = OFFICE_WALK.nearestWalkable(point, 1.5)
  if (!goal) return
  me.click = goal
  me.sitOn = null
}

const clamp = (n: number): Axis => (n > 0 ? 1 : n < 0 ? -1 : 0)

/** Whom to walk round, as the server does (othersThan): everybody on their feet, chairs being pulled out, and Ada. */
function others(): Point[] {
  const { players, selfId } = useNet.getState()
  const near = [...sitters.values()].filter((s) => s.busy).map((s) => busySpot(s.seat!))
  for (const p of Object.values(players)) if (p.id !== selfId && !p.seat && inTheWay(p.pose)) near.push({ x: p.x, z: p.z })
  if (!adaSnap.seat && (adaSnap.x || adaSnap.z)) near.push({ x: adaSnap.x, z: adaSnap.z })
  return near
}

function step(held: Set<string>) {
  const p = me.predictor
  const near = others()
  let sx = 0
  let sy = 0
  for (const code of held) {
    const k = KEYS[code]
    if (k) { sx += k[0]; sy += k[1] }
  }
  if (sx || sy) me.sitOn = null
  if (me.seat || !me.sitter.free) {
    // Seated: a move stands you up first (the server puts you beside the chair), then goes on.
    if (me.click) me.afterStand = me.click
    if (me.seat && (sx || sy || me.click)) standUp()
    me.click = null
    return
  }
  if (me.afterStand) { me.click = me.afterStand; me.afterStand = null }
  if (me.click) {
    const { x, z } = me.click
    me.click = null
    const seq = p.nextSeq()
    send.moveTarget(seq, x, z)
    p.tick({ kind: 'target', x, z }, seq, TICK_DT, near)
    return
  }
  if (sx || sy) {
    const { dx, dz } = screenToIntent(clamp(sx), clamp(sy))
    const seq = p.nextSeq()
    send.moveIntent(seq, dx, dz)
    p.tick({ kind: 'intent', dx, dz }, seq, TICK_DT, near)
    me.heldSent = true
    return
  }
  if (me.heldSent) {
    me.heldSent = false
    const seq = p.nextSeq()
    send.moveIntent(seq, 0, 0)
    p.tick({ kind: 'intent', dx: 0, dz: 0 }, seq, TICK_DT, near)
    return
  }
  p.tick(null, null, TICK_DT, near)   // keep following a route with nothing to send
}

function useKeys() {
  const held = useRef(new Set<string>())
  useEffect(() => {
    const typing = (e: KeyboardEvent) =>
      e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement
    const down = (e: KeyboardEvent) => {
      if (typing(e) || !inOffice(useApp.getState())) return
      if (KEYS[e.code]) held.current.add(e.code)
      if (KEYS[e.code]) e.preventDefault()
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.code === 'KeyE') eAction()?.run()
      const n = /^Digit([1-6])$/.exec(e.code)
      if (n) send.emote(EMOTES[Number(n[1]) - 1])
    }
    const up = (e: KeyboardEvent) => held.current.delete(e.code)
    const clear = () => held.current.clear()
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', clear)
    }
  }, [])
  return held
}

const myMotion = () => avatar
avatar.sitter = me.sitter

export default function Me() {
  const held = useKeys()
  const root = useRef<THREE.Group>(null)
  const name = useApp((s) => s.name)
  const setZone = useOfficeUi((s) => s.setZone)
  const selfId = useNet((s) => s.selfId)
  const video = useMedia((s) => (selfId ? s.videos[selfId] : undefined))
  const talking = useMedia((s) => (selfId ? s.speaking.includes(selfId) : false))
  const bubble = useNet((s) => myCall(s)?.kind === 'call')
  const look = useLook(selfId)
  const scale = useMemo(() => hipsScale(BODIES.find((b) => b.id === look.body) ?? BODIES[0]), [look.body])

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.25)
    const p = me.predictor
    const net = useNet.getState()
    if (net.selfId !== me.selfId) {
      me.selfId = net.selfId
      me.lastAcked = -1
      me.acc = 0
      const self = net.selfId ? net.players[net.selfId] : undefined
      if (self) p.reset(self.x, self.z, self.facing)
    }
    const self = net.selfId ? net.players[net.selfId] : undefined
    if (self && isOnline() && self.seat !== me.seat) {
      // Sat down or stood up: the server moved us (to the chair, or beside it).
      me.seat = self.seat
      if (me.seat && me.seat === me.sitOn) me.sitOn = null
      me.standing = false
      p.reset(self.x, self.z, self.facing)
      me.lastAcked = self.lastSeq
    }
    if (self && me.sitOn && isOnline() && !me.seat && me.sitter.seat === null) towardsSeat(self)
    avatar.action = doing(self)
    avatar.emote = self?.emote ?? ''
    avatar.talking = Boolean(self && useMedia.getState().speaking.includes(self.id))
    if (self && isOnline() && self.lastSeq !== me.lastAcked) {
      me.lastAcked = self.lastSeq
      p.reconcile({ x: self.x, z: self.z, facing: self.facing, lastSeq: self.lastSeq })
    }
    if (!inOffice(useApp.getState())) held.current.clear()
    me.acc = Math.min(me.acc + dt, 0.25)
    while (me.acc >= TICK_DT) {
      me.acc -= TICK_DT
      if (self && isOnline() && me.sitter.seat === null && p.seq === self.lastSeq) p.follow(self)
      step(held.current)
    }
    p.decay(dt)
    const { sitter } = me
    sitter.update(dt, me.seat, { ...p.draw(me.acc / TICK_DT), facing: p.sim.facing, speed: p.sim.speed }, scale)
    avatar.x = sitter.x
    avatar.z = sitter.z
    avatar.facing = p.sim.facing
    avatar.pose = p.sim.pose
    avatar.speed = sitter.speed
    root.current?.position.set(avatar.x, 0, avatar.z)
    if (root.current) root.current.rotation.y = sitter.facing
    const zone = zoneAt(avatar.x, avatar.z)
    if (zone?.id !== useOfficeUi.getState().zone?.id) setZone(zone)
  }, FIRST)

  return <Person ref={root} name={name || 'You'} bodyId={look.body} look={look} motion={myMotion} me video={bubble ? video : undefined} talking={talking} />
}

if (import.meta.env.DEV && typeof window !== 'undefined') {
  // test hook for screenshots and e2e: __officeDebug.walkTo({x, z}), .avatar
  (window as unknown as Record<string, unknown>).__officeDebug = { avatar, walkTo, goSit, seatNear, seats, eAction, sitter: me.sitter, players: () => useNet.getState().players, net: useNet, media: useMedia, send, lk: liveKitRoom }
}
