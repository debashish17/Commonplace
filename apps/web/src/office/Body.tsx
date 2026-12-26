import { useGLTF } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { Component, useEffect, useMemo, useRef, type ReactNode } from 'react'
import * as THREE from 'three'
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { BODIES, CORE_MOVES, PEOPLE, meshesFor, type Look, type LookPart } from '@office/shared'
import { accessoryFor } from './accessories'
import Figure from './Figure'
import { Moves, clipsFor, type Motion } from './moves'
import { peopleStats } from './peopleStats'
import { usePrepared } from './programs'

/**
 * A person's body: one of the baked Mixamo characters (roadmap M2), playing the move that
 * matches what they do (M9: walking at the speed they cross the floor so feet do not slide,
 * sitting, typing, emotes, now and then an idle variation; moves.ts), recoloured and
 * wearing an accessory as their look says. Someone off screen is not animated until they come
 * back into view.
 */
const REACH = 1.2   // metres: a sphere this big round the feet holds the whole body
const EXTRA_MOVES = PEOPLE.moves.find((m) => m.set === 'extra') ?? CORE_MOVES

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
/** Below this opacity a texel of hair is left out (see the traverse in Character). */
const HAIR_CUT = 0.35
/** Drawn after the glass walls (renderOrder 0), before the light overlay (Lighting, 5). */
const HAIR_ORDER = 2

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
  const model = useMemo(() => {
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
        // Hair is blended, and a blended card writes depth all over, its clear edges too: the
        // ambient occlusion then reads that edge as solid and draws a grey rim round the head.
        // Texels that are nearly clear are dropped instead, so only the hair itself is solid.
        const material = mesh.material as THREE.Material
        if (!Array.isArray(mesh.material) && material.transparent && material.alphaTest < HAIR_CUT) {
          material.alphaTest = HAIR_CUT
          material.needsUpdate = true
        }
        // All glass is one mesh, sorted by its centre in the middle of the office: a person beyond
        // that had their hair drawn first, and the glass then left out wherever the hair was, its
        // soft edge too, an untinted rim round the head. Hair comes after the glass.
        if (material.transparent) mesh.renderOrder = HAIR_ORDER
      }
    })
    m.updateMatrixWorld(true)
    const head = m.getObjectByName('Head')
    if (head && accessory !== 'none') head.add(accessoryFor(accessory, head))
    return m
  }, [scene, body, colours, accessory])
  const prepared = usePrepared(model)
  const moves = useMemo(() => new Moves(model, body, clipsFor(body, [...core.animations, ...extra.animations])), [model, body, core.animations, extra.animations])
  const pending = useRef(0)   // seconds the moves have not been given yet, while off screen

  // stop on unmount; a remount (React StrictMode in development) starts again
  useEffect(() => () => moves.stop(), [moves])

  useFrame(({ camera, gl, clock }, dt) => {
    const t0 = performance.now()
    peopleStats.frame(gl.info.render.frame)
    const doing = motion()
    pending.current += dt
    model.getWorldPosition(sphere.center)
    sphere.center.y += 0.9
    sphere.radius = REACH
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    frustum.setFromProjectionMatrix(projection)
    const visible = prepared && frustum.intersectsSphere(sphere)
    model.visible = visible
    if (visible) {
      moves.update(Math.min(pending.current, 1), clock.elapsedTime, doing)
      pending.current = 0
    }
    peopleStats.count(visible, performance.now() - t0)
  })

  return <>{!prepared && waiting}<primitive object={model} visible={false} /></>
}

// bodies load as people appear (about 1 MB each); the moves every body shares load with the office
useGLTF.preload(CORE_MOVES.url, false, true)
useGLTF.preload(EXTRA_MOVES.url, false, true)
