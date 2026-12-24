import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'

// The Mixamo files from the old repo's bake are meshopt-compressed.
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)

/** Load a GLB if the file is there; null when it is not (Vite answers a missing file with the page). */
export async function loadIfPresent(url: string): Promise<GLTF | null> {
  const res = await fetch(url, { method: 'GET' })
  const type = res.headers.get('content-type') ?? ''
  if (!res.ok || type.includes('html')) return null
  const data = await res.arrayBuffer()
  return loader.parseAsync(data, '')
}

/** Triangles, bones, blend shapes and materials of a model, for the score sheet. */
export function measure(root: THREE.Object3D) {
  let triangles = 0
  let morphs = 0
  let meshes = 0
  const bones = new Set<string>()
  const materials = new Set<string>()
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (mesh.isMesh) {
      meshes += 1
      const g = mesh.geometry
      triangles += (g.index ? g.index.count : g.attributes.position.count) / 3
      morphs = Math.max(morphs, Object.keys(mesh.morphTargetDictionary ?? {}).length)
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(m.uuid)
    }
    if ((o as THREE.Bone).isBone) bones.add(o.name)
  })
  return { triangles: Math.round(triangles), morphs, bones: bones.size, materials: materials.size, meshes }
}

/** Scale a character to a 1.75 m standing height, feet on the floor. */
export function normalise(root: THREE.Object3D, height = 1.75) {
  root.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(root)
  const h = box.max.y - box.min.y
  if (!Number.isFinite(h)) return // nothing to measure (an animation-only file)
  if (h > 0) root.scale.multiplyScalar(height / h)
  root.updateMatrixWorld(true)
  const after = new THREE.Box3().setFromObject(root)
  root.position.y -= after.min.y
}
