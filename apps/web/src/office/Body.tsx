import { useGLTF } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { Component, useEffect, useMemo, useRef, type ReactNode } from 'react'
import * as THREE from 'three'
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { BODIES, CORE_MOVES, IDLE_VARIANTS, PEOPLE, SEATED, clipFor, hipsScale, meshesFor, type BodyInfo, type Look, type LookPart } from '@office/shared'
import { accessoryFor, cupFor } from './accessories'
import Figure from './Figure'
import { peopleStats } from './peopleStats'
import { usePrepared } from './programs'

/**
 * A person's body: one of the baked Mixamo characters (roadmap M2), playing the move that
 * matches what they do (M9: walking at the speed they cross the floor so feet do not slide,
 * sitting, typing, a drink, emotes, now and then an idle variation), recoloured and wearing an
 * accessory as their look says. Moves blend over FADE seconds. Someone off screen is not
 * animated until they come back into view.
 */
export type Motion = { pose: string; speed: number; action?: string; emote?: string; talking?: boolean }

const FADE = 0.3
/** M11: starting and stopping blend a little longer, so walking eases in and out. */
const FADE_MOVE = 0.42
const MOVING = new Set(['idle', 'talk', 'walk_m', 'walk_f', 'jog'])
/** M11: played once between standing and seated. */
const TRANSITIONS = new Set(['sit_down', 'stand_up'])
const REACH = 1.2   // metres: a sphere this big round the feet holds the whole body
const EXTRA_MOVES = PEOPLE.moves.find((m) => m.set === 'extra') ?? CORE_MOVES
const SECONDS = new Map(PEOPLE.moves.flatMap((m) => m.clips.map((c) => [c.name, c.seconds] as const)))

/** All moves with the hips' travel scaled to each body, made once per body. */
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

/**
 * A recoloured copy of a body's material: the texture's brightness times the chosen colour, so
 * folds and seams stay while the colour changes. (Linear-space tint; three converts the hex.)
 */
function tinted(source: THREE.Material, hex: string): THREE.Material {
  const m = source.clone() as THREE.MeshStandardMaterial
  const tint = { value: new THREE.Color(hex) }
  m.onBeforeCompile = (shader) => {
    shader.uniforms.tint = tint
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec3 tint;\nvoid main() {')
      .replace('#include <map_fragment>', `
#ifdef USE_MAP
  vec4 texel = texture2D( map, vMapUv );
  float lum = dot( texel.rgb, vec3( 0.299, 0.587, 0.114 ) );
  diffuseColor *= vec4( tint * ( 0.45 + 1.1 * lum ), texel.a );
#else
  diffuseColor.rgb *= tint;
#endif`)
  }
  m.customProgramCacheKey = () => 'office-tint'
  return m
}

const PARTS: LookPart[] = ['top', 'bottom', 'shoes', 'hair']

const frustum = new THREE.Frustum()
const projection = new THREE.Matrix4()
const sphere = new THREE.Sphere()

/** `waiting` shows in the body's place until it can be drawn without stopping the page. */
type Props = { bodyId: string; look?: Look; motion: () => Motion; waiting?: ReactNode }

/** Without its file a person is a simple figure; the office opens all the same. */
class OrFigure extends Component<{ figure: ReactNode; children: ReactNode }, { missing: boolean }> {
  state = { missing: false }
  static getDerivedStateFromError() {
    return { missing: true }
  }
  render() {
    return this.state.missing ? this.props.figure : this.props.children
  }
}

export default function Body(props: Props) {
  return <OrFigure figure={<Figure bodyId={props.bodyId} look={props.look} motion={props.motion} />}><Character {...props} /></OrFigure>
}

function Character({ bodyId, look, motion, waiting }: Props) {
  const body = BODIES.find((b) => b.id === (look?.body ?? bodyId)) ?? BODIES[0]
  const { scene } = useGLTF(body.url, false, true)
  const core = useGLTF(CORE_MOVES.url, false, true)
  const extra = useGLTF(EXTRA_MOVES.url, false, true)
  const colours = look ? PARTS.map((p) => look[p] ?? '').join(',') : ''
  const accessory = look?.accessory ?? 'none'
  const { model, cup } = useMemo(() => {
    const m = cloneSkinned(scene)
    const recolour = new Map<string, string>()
    colours.split(',').forEach((hex, i) => { if (hex) for (const name of meshesFor(body, PARTS[i])) recolour.set(name, hex) })
    m.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (mesh.isMesh) {
        // no sun shadow: the shadow map is drawn only when the view moves (Lighting), so a walking
        // person would leave stale shadows behind; ambient occlusion grounds them instead
        mesh.castShadow = false
        mesh.frustumCulled = false   // skinned bounds do not follow the moves; Body skips off-screen people itself
        const hex = recolour.get(mesh.name)
        if (hex && !Array.isArray(mesh.material)) mesh.material = tinted(mesh.material, hex)
      }
    })
    m.updateMatrixWorld(true)
    const head = m.getObjectByName('Head')
    if (head && accessory !== 'none') head.add(accessoryFor(accessory, head))
    const hand = m.getObjectByName('LeftHand')
    const held = hand ? cupFor(hand) : null
    if (hand && held) { held.visible = false; hand.add(held) }
    return { model: m, cup: held }
  }, [scene, body, colours, accessory])
  const prepared = usePrepared(model)
  const mixer = useMemo(() => new THREE.AnimationMixer(model), [model])
  const clips = useMemo(() => clipsFor(body, [...core.animations, ...extra.animations]), [body, core.animations, extra.animations])
  const playing = useRef<{ name: string; action: THREE.AnimationAction } | null>(null)
  const pending = useRef(0)   // seconds not yet given to the mixer while off screen
  const idle = useRef({ since: 0, variant: '', until: 0, next: 10 + Math.random() * 10 })
  const change = useRef<{ seated: boolean | null; clip: string; until: number }>({ seated: null, clip: '', until: 0 })

  // stop on unmount, and forget what was playing so a remount (React StrictMode in development) starts it again
  useEffect(() => () => { mixer.stopAllAction(); mixer.uncacheRoot(model); playing.current = null }, [mixer, model])

  useFrame(({ camera, gl, clock }, dt) => {
    const t0 = performance.now()
    peopleStats.frame(gl.info.render.frame)
    const { pose, speed, action = '', emote = '', talking = false } = motion()
    const chosen = clipFor(body, pose, speed, action, emote, talking)
    let clip = chosen.clip
    // Standing still a while: now and then an idle variation, then back to the idle.
    const now = clock.elapsedTime
    const id = idle.current
    if (clip === 'idle') {
      if (!id.since) id.since = now
      if (!id.variant && now - id.since > id.next) {
        id.variant = IDLE_VARIANTS[Math.floor(Math.random() * IDLE_VARIANTS.length)]
        id.until = now + Math.min(8, SECONDS.get(id.variant) ?? 4)
      }
      if (id.variant && now < id.until) clip = id.variant
      else if (id.variant) { id.variant = ''; id.since = now; id.next = 12 + Math.random() * 14 }
    } else {
      id.since = 0
      id.variant = ''
    }
    // Sitting down or standing up: the move between, once, unless they walk off or emote.
    const seated = SEATED.has(action)
    const ch = change.current
    if (ch.seated !== seated) {
      const between = seated ? 'sit_down' : 'stand_up'
      if (ch.seated !== null && clips.has(between)) { ch.clip = between; ch.until = now + (SECONDS.get(between) ?? 1.5) * 0.92 }
      ch.seated = seated
    }
    if (ch.clip && (now >= ch.until || pose === 'walk' || pose === 'jog' || emote)) ch.clip = ''
    if (ch.clip) clip = ch.clip
    if (playing.current?.name !== clip) {
      const next = clips.get(clip) ?? clips.get('idle')
      if (next) {
        const a = mixer.clipAction(next)
        const once = TRANSITIONS.has(clip)
        a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity)
        a.clampWhenFinished = once
        const fade = playing.current && MOVING.has(playing.current.name) && MOVING.has(clip) ? FADE_MOVE : FADE
        a.reset().setEffectiveWeight(1).fadeIn(playing.current ? fade : 0).play()
        playing.current?.action.fadeOut(fade)
        playing.current = { name: clip, action: a }
      }
    }
    if (playing.current) playing.current.action.timeScale = ch.clip ? 1 : chosen.rate
    if (cup) cup.visible = action === 'drink'
    pending.current += dt
    model.getWorldPosition(sphere.center)
    sphere.center.y += 0.9
    sphere.radius = REACH
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    frustum.setFromProjectionMatrix(projection)
    const visible = prepared && frustum.intersectsSphere(sphere)
    model.visible = visible
    if (visible) {
      mixer.update(Math.min(pending.current, 1))
      pending.current = 0
    }
    peopleStats.count(visible, performance.now() - t0)
  })

  return <>{!prepared && waiting}<primitive object={model} visible={false} /></>
}

// bodies load as people appear (about 1 MB each); the moves every body shares load with the office
useGLTF.preload(CORE_MOVES.url, false, true)
useGLTF.preload(EXTRA_MOVES.url, false, true)
