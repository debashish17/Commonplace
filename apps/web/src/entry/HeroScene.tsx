import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { BODIES, OFFICE_WALK, WORLD, emoteSeconds, hipsScale, planWalk, seatById, stepAda, type Look, type Point } from '@office/shared'
import Architecture from '../office/Architecture'
import { place } from '../office/CameraRig'
import Desktops from '../office/Desktops'
import Furniture, { type Region } from '../office/Furniture'
import Lighting from '../office/Lighting'
import type { Motion } from '../office/moves'
import Person from '../office/Person'
import { Sitter } from '../office/seating'
import Sprites from '../office/Sprites'
import { FIRST } from '../office/state'
import { WallScreen, type Screen } from '../office/WallScreens'

/**
 * The front page's office, live: the part of it its picture shows (scripts/pictures.mjs, "office"),
 * drawn over that picture in the same place. Theo and Priya talk in the Acme room, and somebody walks
 * down the corridor and back. Click somebody and they wave at you.
 *
 * Only what the picture shows is loaded: its furniture, and two people's bodies (one worn twice,
 * in other clothes). It stops drawing when it is scrolled out of view.
 */

/** As the picture: its middle on the floor, pixels per metre at 1440 wide, and its cut. */
const AT: [number, number] = [15.8, 2]
const ZOOM_AT_1440 = 56
const CUT: Region = [-0.13, -0.13, 50, 8.88]
const BASE = 0.28

const chair = (x: number, z: number) => `seating.visitor-chair@${x.toFixed(2)},${z.toFixed(2)}`
const SCREEN: Screen = {
  zoneId: 'acme_room', title: 'Acme Co', subtitle: 'Contact: Alex Morgan', status: 'active', clientId: null,
  lines: [{ label: 'Next milestone', value: 'Design sign-off · 14 Jan' }, { label: 'Open tasks', value: '3 (1 blocked)' }, { label: 'Promises', value: '2 open · next 18 Jan' }],
  timeline: ['23 Dec  Promise: send the launch plan by 18 Jan', '22 Dec  Fix the checkout redirect: blocked', '19 Dec  Design sign-off moved to 14 Jan'],
}

/** What somebody does, one step after another, and again from the top. */
type Step =
  | { walk: [number, number] }
  | { sit: string; for: number }
  | { wave: number }
  | { talk: number; face?: [number, number] }
  | { wait: number }
type Role = { body: string; look?: Partial<Look>; start: [number, number] | { seat: string }; talking?: boolean; script: Step[] }

const EAST = Math.PI / 2, WEST = -EAST
const ROLES: Role[] = [
  { body: 'lewis', start: { seat: chair(13.7, 2.9) }, talking: true, script: [] },
  { body: 'elizabeth', look: { top: '#3d6b5a', bottom: '#2d2f36', hair: '#2a1d16' }, start: { seat: chair(13, 3.6) }, script: [] },
  // somebody walking down the corridor, and back
  { body: 'elizabeth', start: [28, 7.7], script: [{ walk: [5, 7.7] }, { wait: 1.5 }, { walk: [28, 7.7] }, { wait: 1.5 }] },
]

/** Somebody running their script; `others`: where everybody is, to walk round them. */
function Actor({ role, i, everyone }: { role: Role; i: number; everyone: Point[] }) {
  const root = useRef<THREE.Group>(null)
  const [sitter] = useState(() => new Sitter())
  const body = BODIES.find((b) => b.id === role.body) ?? BODIES[0]
  const scale = hipsScale(body)
  const motion = useRef<Motion>({ pose: 'stand', speed: 0, sitter, talking: role.talking ?? false })
  const me = useRef(start(role))
  /** Until when they wave back at whoever clicked them; asked for: from the next frame. */
  const waved = useRef(0)
  const asked = useRef(false)
  useFrame(({ clock }, delta) => {
    const dt = Math.min(delta, 0.1), now = clock.elapsedTime
    const s = me.current
    if (asked.current) { waved.current = now + emoteSeconds('wave', !!sitter.seat); asked.current = false }
    const step = role.script[s.step]
    const next = () => { s.step = (s.step + 1) % role.script.length; s.since = now; s.path = null }
    if (step && 'walk' in step && sitter.free) {
      s.path ??= planWalk({ x: s.x, z: s.z }, { x: step.walk[0], z: step.walk[1] }, OFFICE_WALK)
      const others = everyone.filter((_, k) => k !== i)
      const moved = stepAda({ x: s.x, z: s.z, facing: s.facing, speed: s.speed, path: s.path }, dt, OFFICE_WALK, others)
      Object.assign(s, { x: moved.x, z: moved.z, facing: moved.facing, speed: moved.speed, path: moved.path })
      if (!moved.path.length) next()
    } else if (step && 'sit' in step) {
      const seat = seatById(step.sit)
      if (!s.seat && seat) {
        // to the seat's way in first, then onto it
        s.path ??= planWalk({ x: s.x, z: s.z }, seat.out, OFFICE_WALK)
        const moved = stepAda({ x: s.x, z: s.z, facing: s.facing, speed: s.speed, path: s.path }, dt, OFFICE_WALK, [])
        Object.assign(s, { x: moved.x, z: moved.z, facing: moved.facing, speed: moved.speed, path: moved.path })
        if (!moved.path.length) { s.seat = step.sit; s.since = now }
      } else if (now - s.since > step.for) {
        s.seat = ''
        if (sitter.free) { s.x = sitter.x; s.z = sitter.z; s.facing = sitter.facing; next() }
      }
    } else if (step && 'wave' in step) {
      if (now - s.since > step.wave) next()
    } else if (step && 'talk' in step) {
      if (step.face) s.facing = Math.atan2(step.face[0] - s.x, step.face[1] - s.z)
      if (now - s.since > step.talk) next()
    } else if (step && 'wait' in step) {
      if (now - s.since > step.wait) next()
    }
    if (step && !('walk' in step) && !(('sit' in step) && !s.seat && s.path?.length)) s.speed = 0
    sitter.update(dt, s.seat, { x: s.x, z: s.z, facing: s.facing, speed: s.speed }, scale)
    root.current?.position.set(sitter.x, 0, sitter.z)
    if (root.current) root.current.rotation.y = sitter.facing
    everyone[i] = { x: sitter.x, z: sitter.z }
    const m = motion.current
    m.pose = s.speed > 0 ? 'walk' : 'stand'
    m.speed = s.speed
    m.action = sitter.seat ? 'sit' : ''
    m.emote = (step && 'wave' in step) || now < waved.current ? 'wave' : ''
    m.talking = role.talking || (!!step && 'talk' in step)
  }, FIRST)
  const look = { body: role.body, top: null, bottom: null, shoes: null, hair: null, accessory: 'none', ...role.look } as Look
  return <Person ref={root} name="" bodyId={role.body} look={look} motion={() => motion.current} onSelect={() => { asked.current = true }} />
}

function start(role: Role) {
  const at = Array.isArray(role.start) ? { x: role.start[0], z: role.start[1] } : seatById(role.start.seat)?.out ?? { x: 0, z: 0 }
  return {
    x: at.x, z: at.z, facing: Array.isArray(role.start) ? (role.start[0] > 12 ? WEST : EAST) : 0, speed: 0,
    path: null as Point[] | null, step: 0, since: 0,
    seat: Array.isArray(role.start) ? '' : role.start.seat,
  }
}

function Camera() {
  const camera = useThree((s) => s.camera) as THREE.OrthographicCamera
  const { gl, size } = useThree()
  useLayoutEffect(() => {
    camera.near = 0.1
    camera.far = 300
    place(camera, ...AT)
    camera.zoom = (ZOOM_AT_1440 * size.width) / 1440
    camera.updateProjectionMatrix()
    const [x0, z0, x1, z1] = CUT
    gl.clippingPlanes = [new THREE.Plane(new THREE.Vector3(1, 0, 0), -x0), new THREE.Plane(new THREE.Vector3(-1, 0, 0), x1), new THREE.Plane(new THREE.Vector3(0, 0, 1), -z0), new THREE.Plane(new THREE.Vector3(0, 0, -1), z1)]
  }, [camera, gl, size])
  return null
}

/** What the model stands on. */
function Base() {
  const [x0, z0, x1, z1] = CUT
  return (
    <mesh position={[(x0 + x1) / 2, -BASE / 2 - 0.002, (z0 + Math.min(z1, WORLD.depth)) / 2]} receiveShadow>
      <boxGeometry args={[x1 - x0 - 0.004, BASE, Math.min(z1, WORLD.depth) - z0 - 0.004]} />
      <meshStandardMaterial color="#e9e6de" roughness={0.95} />
    </mesh>
  )
}

/** Tells the page once everything in it has loaded and been drawn. */
function Ready({ onReady }: { onReady: () => void }) {
  const frames = useRef(0)
  useFrame(() => { if (++frames.current === 3) onReady() })
  return null
}

export default function HeroScene({ onReady }: { onReady: () => void }) {
  const host = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(true)
  const everyone = useMemo<Point[]>(() => ROLES.map(() => ({ x: 0, z: 0 })), [])
  useEffect(() => {
    const el = host.current
    if (!el) return
    const seen = new IntersectionObserver(([e]) => setVisible(e.isIntersecting))
    seen.observe(el)
    return () => seen.disconnect()
  }, [])
  return (
    <div ref={host} className="hero-live">
      <Canvas orthographic shadows="soft" dpr={[1, 1.5]} frameloop={visible ? 'always' : 'never'}
        gl={{ alpha: true, antialias: true, powerPreference: 'high-performance' }}
        camera={{ position: [0, 50, 0], zoom: 56 }}>
        <Camera />
        <Lighting />
        <Architecture />
        <Base />
        <Suspense fallback={null}>
          <Furniture within={CUT} />
          <Desktops />
          <Sprites within={CUT} />
          <WallScreen screen={SCREEN} />
          {ROLES.map((role, i) => <Actor key={i} role={role} i={i} everyone={everyone} />)}
          <Ready onReady={onReady} />
        </Suspense>
      </Canvas>
    </div>
  )
}
