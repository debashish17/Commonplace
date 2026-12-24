import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { ZONES } from '@office/shared'
import { avatar, view } from '../office/state'
import { loadIfPresent, measure, normalise } from './load'
import { mergeParts } from './merge'
import { coverage, retargetClip, rigOf, type Rig } from './retarget'
import { ANIMATION_SOURCES, SLOTS, setSlot, slotUrl, useTrial, type SlotId } from './store'

/** Where the candidates stand: the middle of the town hall, in a row 1.6 m apart. */
const hall = ZONES.find((z) => z.id === 'town_hall') ?? ZONES[0]
export const STAGE = { x: hall.x + hall.w / 2, z: hall.z + hall.d / 2 }
const GAP = 1.6
/** Face the camera (it looks from the south-west), turned a little for a three-quarter view. */
const FACE = -Math.PI / 4 + 0.35
/** Screen-horizontal on the floor, so the row reads left to right. */
const ROW = { x: Math.SQRT1_2, z: Math.SQRT1_2 }
const onRow = (along: number, back = 0): [number, number] =>
  [STAGE.x + ROW.x * along - ROW.x * back, STAGE.z + ROW.z * along + ROW.z * back]

type Loaded = { id: SlotId; template: THREE.Object3D; clips: Map<string, THREE.AnimationClip> }

/** Load the shared animations and every candidate that is present, and retarget the clips once each. */
async function loadAll(): Promise<{ loaded: Loaded[]; clipNames: string[] }> {
  const sources: { prefix: string; clips: THREE.AnimationClip[]; rig: Rig }[] = []
  for (const src of ANIMATION_SOURCES) {
    const anim = await loadIfPresent(src.url).catch(() => null)
    if (!anim) continue
    normalise(anim.scene)
    // A file with a skinned body has real bones; an animation-only file has plain nodes.
    let skinned = false
    anim.scene.traverse((o) => { if ((o as THREE.Bone).isBone) skinned = true })
    sources.push({ prefix: src.prefix, clips: anim.animations, rig: rigOf(anim.scene, !skinned) })
  }
  useTrial.setState({ animations: sources.length ? 'ready' : 'missing' })
  const loaded: Loaded[] = []
  for (const slot of SLOTS) {
    const gltf = await loadIfPresent(slotUrl(slot.id)).catch((e: unknown) => {
      console.warn(`trial: ${slot.id} failed to load`, e)
      setSlot(slot.id, { state: 'failed' })
      return undefined
    })
    if (gltf === undefined) continue
    if (gltf === null) {
      setSlot(slot.id, { state: 'missing' })
      continue
    }
    const template = gltf.scene
    template.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true
        o.receiveShadow = true
        o.frustumCulled = false // skinned bounds do not follow the animation
      }
    })
    normalise(template)
    const rig = rigOf(template)
    const clips = new Map<string, THREE.AnimationClip>()
    for (const clip of gltf.animations) clips.set(`own: ${clip.name}`, clip)
    for (const src of sources) for (const clip of src.clips) clips.set(src.prefix + clip.name, retargetClip(clip, src.rig, rig))
    const parts = measure(template)
    const merged = mergeParts(template)
    setSlot(slot.id, { state: 'ready', ...parts, coverage: coverage(rig), parts: parts.meshes, meshes: parts.meshes - merged })
    loaded.push({ id: slot.id, template, clips })
  }
  const shared = sources.flatMap((s) => s.clips.map((c) => s.prefix + c.name).sort())
  const own = [...new Set(loaded.flatMap((l) => [...l.clips.keys()].filter((k) => k.startsWith("own: "))))].sort()
  const clipNames = [...own, ...shared]
  return { loaded, clipNames }
}

/** One copy of a candidate, playing the chosen clip. */
function Person({ item, at, phase }: { item: Loaded; at: [number, number]; phase: number }) {
  const clip = useTrial((s) => s.clip)
  const object = useMemo(() => cloneSkinned(item.template), [item])
  const mixer = useMemo(() => new THREE.AnimationMixer(object), [object])
  useEffect(() => {
    const chosen = (clip && item.clips.get(clip)) ?? undefined
    mixer.stopAllAction()
    if (!chosen) return
    const action = mixer.clipAction(chosen)
    action.reset().play()
    action.time = phase * chosen.duration
    return () => { action.stop() }
  }, [clip, item, mixer, phase])
  useFrame((_, dt) => mixer.update(dt))
  return <primitive object={object} position={[at[0], 0, at[1]]} rotation={[0, FACE, 0]} />
}

/** Frame rate, triangles and draw calls, sampled twice a second. */
function Stats() {
  const gl = useThree((s) => s.gl)
  const acc = useRef({ frames: 0, time: 0, triangles: 0, calls: 0 })
  useEffect(() => {
    gl.info.autoReset = false // count every pass of a frame (scene, shadows, effects), not just the last
    return () => { gl.info.autoReset = true }
  }, [gl])
  useFrame((_, dt) => {
    acc.current.triangles = gl.info.render.triangles
    acc.current.calls = gl.info.render.calls
    gl.info.reset()
    acc.current.frames += 1
    acc.current.time += dt
    if (acc.current.time < 0.5) return
    useTrial.setState({
      stats: { fps: Math.round(acc.current.frames / acc.current.time), triangles: acc.current.triangles, calls: acc.current.calls },
    })
    acc.current = { frames: 0, time: 0, triangles: 0, calls: 0 }
  })
  return null
}

/** The M2 trial: candidates side by side, or 15 of one to test the cost of a full office. */
export default function TrialStage() {
  const [loaded, setLoaded] = useState<Loaded[]>([])
  const crowd = useTrial((s) => s.crowd)
  useEffect(() => {
    ;(window as unknown as { __trial?: unknown }).__trial = { view, useTrial } // dev hook: zoom and pick clips from scripts
    const [lookX, lookZ] = onRow(0, -1) // a metre behind the row, so standing people sit mid-screen
    avatar.x = lookX
    avatar.z = lookZ
    view.zoom = 150
    let live = true
    void loadAll().then(({ loaded: items, clipNames }) => {
      if (!live) return
      setLoaded(items)
      const idle = clipNames.find((n) => n === 'Mixamo · idle') ?? clipNames.find((n) => !n.startsWith("own: ") && /idle/i.test(n)) ?? clipNames.find((n) => /idle/i.test(n)) ?? clipNames[0] ?? null
      useTrial.setState({ clips: clipNames, clip: idle })
      ;(window as unknown as { __trialReady?: boolean }).__trialReady = true
    })
    return () => { live = false }
  }, [])

  const crowdItem = crowd ? loaded.find((l) => l.id === crowd) : undefined
  return (
    <>
      <Stats />
      {crowdItem
        ? Array.from({ length: 15 }, (_, i) => (
            <Person key={`${crowdItem.id}-${i}`} item={crowdItem} phase={(i * 0.137) % 1}
              at={onRow(((i % 5) - 2) * 1.3, (Math.floor(i / 5) - 1) * 1.5)} />
          ))
        : SLOTS.map((slot, i) => {
            const item = loaded.find((l) => l.id === slot.id)
            return item ? <Person key={slot.id} item={item} phase={0} at={onRow((i - 1.5) * GAP)} /> : null
          })}
    </>
  )
}
