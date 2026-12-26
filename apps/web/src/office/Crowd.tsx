import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import type * as THREE from 'three'
import { BODIES } from '@office/shared'
import type { Motion } from './moves'
import Person, { StandIn } from './Person'
import { peopleStats } from './peopleStats'
import { avatar } from './state'

/**
 * Development only: a test crowd for measuring what people cost. `?crowd=15` puts 15 people in
 * a grid round where you stand, every other one pacing 2 m back and forth, the rest idling, each
 * body in turn; `&capsules` draws the old capsules instead, as the baseline.
 * `__officeDebug.frameCost(ms)` then reports frame times, draw calls, triangles and animation time.
 */
const params = typeof window === 'undefined' ? new URLSearchParams() : new URLSearchParams(window.location.search)
export const CROWD = import.meta.env.DEV ? Number(params.get('crowd') ?? 0) : 0
const CAPSULES = params.has('capsules')
const GAP = 1.6
const PACE = 1.1   // m/s

function Member({ i, origin }: { i: number; origin: { x: number; z: number } }) {
  const root = useRef<THREE.Group>(null)
  const motion = useRef<Motion>({ pose: 'stand', speed: 0 })
  const cols = 5
  const home = { x: origin.x + ((i % cols) - (cols - 1) / 2) * GAP, z: origin.z + (Math.floor(i / cols) + 1) * GAP }
  const pacing = i % 2 === 0
  useFrame(({ clock }) => {
    if (!root.current) return
    if (!pacing) {
      root.current.position.set(home.x, 0, home.z)
      root.current.rotation.y = -Math.PI / 4
      return
    }
    const period = 4 / PACE   // there and back over 2 m
    const t = (clock.elapsedTime + i) % period
    const out = t < period / 2
    const along = out ? t * PACE : 2 - (t - period / 2) * PACE
    root.current.position.set(home.x - 1 + along, 0, home.z)
    root.current.rotation.y = out ? Math.PI / 2 : -Math.PI / 2
    motion.current.pose = 'walk'
    motion.current.speed = PACE
  })
  const name = `Test ${i + 1}`
  if (CAPSULES) return <group ref={root}><StandIn name={name} /></group>
  return <Person ref={root} name={name} bodyId={BODIES[i % BODIES.length].id} motion={() => motion.current} />
}

export default function Crowd() {
  const gl = useThree((s) => s.gl)
  const origin = useMemo(() => ({ x: avatar.x, z: avatar.z }), [])
  useEffect(() => {
    const frameCost = (ms = 4000) => new Promise((resolve) => {
      const gaps: number[] = []
      let last = performance.now()
      let calls = 0, triangles = 0, n = 0
      peopleStats.read()
      gl.info.autoReset = false   // count every pass of a frame (the effects render more than once)
      gl.info.reset()
      const end = last + ms
      const tick = () => {
        const now = performance.now()
        gaps.push(now - last)
        last = now
        calls += gl.info.render.calls
        triangles += gl.info.render.triangles
        gl.info.reset()
        n += 1
        if (now < end) { requestAnimationFrame(tick); return }
        gl.info.autoReset = true
        gaps.sort((a, b) => a - b)
        const mean = gaps.reduce((s, g) => s + g, 0) / gaps.length
        const people = peopleStats.read()
        resolve({
          crowd: CROWD, capsules: CAPSULES, frames: gaps.length,
          fps: +(1000 / mean).toFixed(1), meanMs: +mean.toFixed(2), p95Ms: +gaps[Math.floor(gaps.length * 0.95)].toFixed(2),
          // every render pass of a frame, shadows and effects included; averaged per frame
          drawCalls: Math.round(calls / n), triangles: Math.round(triangles / n),
          peopleAnimated: +people.animatedPerFrame.toFixed(1), animateMsPerFrame: +people.animateMsPerFrame.toFixed(3),
        })
      }
      requestAnimationFrame(tick)
    })
    const debug = (window as unknown as { __officeDebug?: Record<string, unknown> }).__officeDebug
    if (debug) debug.frameCost = frameCost
  }, [gl])
  return <>{Array.from({ length: CROWD }, (_, i) => <Member key={i} i={i} origin={origin} />)}</>
}
