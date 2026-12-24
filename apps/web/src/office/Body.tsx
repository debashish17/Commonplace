import { useGLTF } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { BODIES, CORE_MOVES, hipsScale, moveFor, type BodyInfo } from '@office/shared'
import { peopleStats } from './peopleStats'

/**
 * A person's body: one of the baked Mixamo characters (roadmap M2), playing the move that
 * matches their pose, at the speed they cross the floor so their feet do not slide. Moves blend
 * over FADE seconds. Someone off screen is not animated until they come back into view.
 */
export type Motion = { pose: string; speed: number }

const FADE = 0.25
const REACH = 1.2   // metres: a sphere this big round the feet holds the whole body

/** The core moves with the hips' travel scaled to each body, made once per body. */
const fitted = new Map<string, Map<string, THREE.AnimationClip>>()
function clipsFor(body: BodyInfo, source: THREE.AnimationClip[]): Map<string, THREE.AnimationClip> {
  let clips = fitted.get(body.id)
  if (clips) return clips
  const k = hipsScale(body)
  clips = new Map()
  for (const clip of source) {
    const c = clip.clone()
    for (const t of c.tracks) if (t.name === 'Hips.position') t.values = t.values.map((v) => v * k)
    clips.set(c.name, c)
  }
  fitted.set(body.id, clips)
  return clips
}

const frustum = new THREE.Frustum()
const projection = new THREE.Matrix4()
const sphere = new THREE.Sphere()

export default function Body({ bodyId, motion }: { bodyId: string; motion: () => Motion }) {
  const body = BODIES.find((b) => b.id === bodyId) ?? BODIES[0]
  const { scene } = useGLTF(body.url, false, true)
  const moves = useGLTF(CORE_MOVES.url, false, true)
  const model = useMemo(() => {
    const m = cloneSkinned(scene)
    m.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        // no sun shadow: the shadow map is drawn only when the view moves (Lighting), so a walking
        // person would leave stale shadows behind; ambient occlusion grounds them instead
        o.castShadow = false
        o.frustumCulled = false   // skinned bounds do not follow the moves; Body skips off-screen people itself
      }
    })
    return m
  }, [scene])
  const mixer = useMemo(() => new THREE.AnimationMixer(model), [model])
  const clips = clipsFor(body, moves.animations)
  const playing = useRef<{ name: string; action: THREE.AnimationAction } | null>(null)
  const pending = useRef(0)   // seconds not yet given to the mixer while off screen

  // stop on unmount, and forget what was playing so a remount (React StrictMode in development) starts it again
  useEffect(() => () => { mixer.stopAllAction(); mixer.uncacheRoot(model); playing.current = null }, [mixer, model])

  useFrame(({ camera, gl }, dt) => {
    const t0 = performance.now()
    peopleStats.frame(gl.info.render.frame)
    const { pose, speed } = motion()
    const { clip, rate } = moveFor(body, pose, speed)
    if (playing.current?.name !== clip) {
      const next = clips.get(clip) ?? clips.get('idle')
      if (next) {
        const action = mixer.clipAction(next)
        action.reset().setEffectiveWeight(1).fadeIn(playing.current ? FADE : 0).play()
        playing.current?.action.fadeOut(FADE)
        playing.current = { name: clip, action }
      }
    }
    if (playing.current) playing.current.action.timeScale = rate
    pending.current += dt
    model.getWorldPosition(sphere.center)
    sphere.center.y += 0.9
    sphere.radius = REACH
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    frustum.setFromProjectionMatrix(projection)
    const visible = frustum.intersectsSphere(sphere)
    model.visible = visible
    if (visible) {
      mixer.update(Math.min(pending.current, 1))
      pending.current = 0
    }
    peopleStats.count(visible, performance.now() - t0)
  })

  return <primitive object={model} />
}

// bodies load as people appear (about 1 MB each); the moves every body shares load with the office
useGLTF.preload(CORE_MOVES.url, false, true)
