import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/**
 * Merge a character's separate parts into one mesh per material, as a game does after the player picks
 * hair, top and shoes: the parts stay swappable in the source file, but cost one draw call per material.
 * Only skinned meshes that share a skeleton, bind pose and material are merged; meshes with blend
 * shapes (the face) stay separate so they can still talk. Returns how many meshes were merged away.
 */
export function mergeParts(root: THREE.Object3D): number {
  const groups = new Map<string, THREE.SkinnedMesh[]>()
  root.updateMatrixWorld(true)
  root.traverse((o) => {
    const m = o as THREE.SkinnedMesh
    if (!m.isSkinnedMesh || Array.isArray(m.material) || m.morphTargetInfluences?.length) return
    const key = `${m.skeleton.uuid}|${(m.material as THREE.Material).uuid}|${m.bindMatrix.elements.map((e) => e.toFixed(4)).join(',')}|${m.parent?.uuid}|${Object.keys(m.geometry.attributes).sort().join(',')}`
    const list = groups.get(key) ?? []
    list.push(m)
    groups.set(key, list)
  })
  let removed = 0
  for (const list of groups.values()) {
    if (list.length < 2) continue
    const [first, ...rest] = list
    const geos = list.map((m) => {
      const g = m.geometry.clone()
      // Put every part in the first part's local space (they share a parent, so this is their offset).
      g.applyMatrix4(new THREE.Matrix4().copy(first.matrix).invert().multiply(m.matrix))
      return g.index ? g : g.setIndex([...Array(g.attributes.position.count).keys()])
    })
    const merged = mergeGeometries(geos, false)
    if (!merged) continue
    first.geometry = merged
    for (const m of rest) m.removeFromParent()
    removed += rest.length
  }
  return removed
}
