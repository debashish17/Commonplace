import { useFrame } from '@react-three/fiber'
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { awaited } from './loading'

/**
 * Graphics programs, made before they are needed. The first time something with a new kind of
 * material is drawn, the page stops until the browser has made its program: 100 to 280 ms each, and
 * the office needs over 40, so it stood still for five seconds. Asked for together, they are made
 * side by side while the page stays free.
 */

/** Stands for the buffer the effects draw into: the programs differ from those for the screen. */
const buffer = new THREE.WebGLRenderTarget(1, 1)

/** Ask for the programs of everything in `root`, whether or not the camera sees it now. */
export function askFor(root: THREE.Object3D, gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, target: THREE.WebGLRenderTarget | null = buffer): void {
  const before = gl.getRenderTarget()
  gl.setRenderTarget(target)
  gl.compile(root, camera, scene)
  gl.setRenderTarget(before)
}

/** Everything asked for so far is there. */
export const programsMade = (gl: THREE.WebGLRenderer): boolean =>
  ((gl.info.programs ?? []) as unknown as { isReady(): boolean }[]).every((p) => p.isReady())

/**
 * From now on frames are rehearsed: nothing is drawn, and each draw asks for its program instead.
 * So a frame finds all it takes: the office, its shadows and the effects over it. Call the result to
 * draw for real.
 */
export function rehearse(gl: THREE.WebGLRenderer, scene: THREE.Scene): () => void {
  const draw = gl.renderBufferDirect
  const asked = new WeakMap<THREE.Object3D, Set<string>>()
  gl.renderBufferDirect = (camera, of, _geometry, material, object) => {
    const key = `${material.uuid} ${material.side}`   // see-through things are drawn twice: back, then front
    const had = asked.get(object) ?? new Set<string>()
    if (had.has(key)) return
    asked.set(object, had.add(key))
    const mesh = object as THREE.Mesh
    const own = mesh.material
    mesh.material = material
    gl.compile(mesh, camera, of ?? scene)   // a shadow is drawn without a scene, under its lights all the same
    mesh.material = own
  }
  return () => { gl.renderBufferDirect = draw }
}

/** True once every program `root` needs is there: keep it out of the picture until then. */
export function usePrepared(root: THREE.Object3D): boolean {
  const asked = useRef<THREE.Object3D | null>(null)
  const [done, setDone] = useState<THREE.Object3D | null>(null)
  useFrame(({ gl, scene, camera, internal }) => {
    if (done === root) return
    if (asked.current === root) {
      if (programsMade(gl)) setDone(root)
      return
    }
    asked.current = root
    askFor(root, gl, scene, camera, internal.priority > 0 ? buffer : null)   // above 0: the effects do the drawing
  })
  const ready = done === root
  useEffect(() => {
    if (!ready) return awaited.add()
  }, [ready])
  return ready
}
