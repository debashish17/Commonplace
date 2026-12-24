import { useFrame } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import type * as THREE from 'three'
import { OFFICE_WALK, TICK_DT, inTheWay, screenToIntent, zoneAt, type Axis, type Point } from '@office/shared'
import { Predictor } from '../net/predict'
import { liveKitRoom, useMedia } from '../calls/media'
import { isOnline, myCall, send, useNet } from '../net/room'
import { useApp } from '../app/store'
import { bodyFor } from '@office/shared'
import Person from './Person'
import { avatar, useOfficeUi } from './state'

/**
 * The local person: WASD or arrows (Shift jogs) and floor clicks, predicted with the shared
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
}

/** Walk to a floor point (the nearest walkable one). */
export function walkTo(point: Point) {
  const goal = OFFICE_WALK.nearestWalkable(point, 1.5)
  if (goal) me.click = goal
}

const clamp = (n: number): Axis => (n > 0 ? 1 : n < 0 ? -1 : 0)

function others(): Point[] {
  const { players, selfId } = useNet.getState()
  return Object.values(players).filter((p) => p.id !== selfId && inTheWay(p.pose)).map((p) => ({ x: p.x, z: p.z }))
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
  const run = held.has('ShiftLeft') || held.has('ShiftRight')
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
    send.moveIntent(seq, dx, dz, run)
    p.tick({ kind: 'intent', dx, dz, run }, seq, TICK_DT, near)
    me.heldSent = true
    return
  }
  if (me.heldSent) {
    me.heldSent = false
    const seq = p.nextSeq()
    send.moveIntent(seq, 0, 0, false)
    p.tick({ kind: 'intent', dx: 0, dz: 0, run: false }, seq, TICK_DT, near)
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
      if (typing(e) || useApp.getState().mode !== 'office') return
      if (KEYS[e.code] || e.code.startsWith('Shift')) held.current.add(e.code)
      if (KEYS[e.code]) e.preventDefault()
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

export default function Me() {
  const held = useKeys()
  const root = useRef<THREE.Group>(null)
  const name = useApp((s) => s.name)
  const setZone = useOfficeUi((s) => s.setZone)
  const selfId = useNet((s) => s.selfId)
  const video = useMedia((s) => (selfId ? s.videos[selfId] : undefined))
  const talking = useMedia((s) => (selfId ? s.speaking.includes(selfId) : false))
  const bubble = useNet((s) => myCall(s)?.kind === 'call')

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
    if (self && isOnline() && self.lastSeq !== me.lastAcked) {
      me.lastAcked = self.lastSeq
      p.reconcile({ x: self.x, z: self.z, facing: self.facing, lastSeq: self.lastSeq })
    }
    if (useApp.getState().mode !== 'office') held.current.clear()
    me.acc = Math.min(me.acc + dt, 0.25)
    while (me.acc >= TICK_DT) {
      me.acc -= TICK_DT
      step(held.current)
    }
    p.decay(dt)
    const pos = p.draw(me.acc / TICK_DT)
    avatar.x = pos.x
    avatar.z = pos.z
    avatar.facing = p.sim.facing
    avatar.pose = p.sim.pose
    avatar.speed = p.sim.speed
    root.current?.position.set(avatar.x, 0, avatar.z)
    if (root.current) root.current.rotation.y = avatar.facing
    const zone = zoneAt(avatar.x, avatar.z)
    if (zone?.id !== useOfficeUi.getState().zone?.id) setZone(zone)
  })

  return <Person ref={root} name={name || 'You'} bodyId={bodyFor(selfId ?? name ?? 'me').id} motion={myMotion} me video={bubble ? video : undefined} talking={talking} />
}

if (import.meta.env.DEV && typeof window !== 'undefined') {
  // test hook for screenshots and e2e: __officeDebug.walkTo({x, z}), .avatar
  (window as unknown as Record<string, unknown>).__officeDebug = { avatar, walkTo, players: () => useNet.getState().players, net: useNet, media: useMedia, send, lk: liveKitRoom }
}
