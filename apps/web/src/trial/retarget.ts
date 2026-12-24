import * as THREE from 'three'
import { canonicalBone, type Canonical } from './bones'

/** What the retargeter needs from one bone, captured in the rest pose. */
type Rest = {
  bone: THREE.Bone
  /** Rotation relative to the parent at rest. */
  local: THREE.Quaternion
  /** World rotation of the bone and of its parent at rest. */
  world: THREE.Quaternion
  parentWorld: THREE.Quaternion
  /** Parent's world rotation and scale (no translation), to move offsets between spaces. */
  parentLinear: THREE.Matrix3
  position: THREE.Vector3
}

/** A rig as seen by the retargeter: rest data by bone name and by canonical bone, and the hips' height. */
export type Rig = { bones: Map<string, Rest>; byCanonical: Map<Canonical, Rest>; hipsHeight: number }

/** `anyNode`: treat every named node as a bone (animation-only files have no skin, so no THREE.Bone). */
export function rigOf(root: THREE.Object3D, anyNode = false): Rig {
  root.updateMatrixWorld(true)
  const bones = new Map<string, Rest>()
  const byCanonical = new Map<Canonical, Rest>()
  const root0 = new THREE.Vector3().setFromMatrixPosition(root.matrixWorld)
  root.traverse((o) => {
    if (!(o as THREE.Bone).isBone && !(anyNode && o !== root && canonicalBone(o.name))) return
    const bone = o as THREE.Bone
    const parent = bone.parent ?? root
    const rest: Rest = {
      bone,
      local: bone.quaternion.clone(),
      world: bone.getWorldQuaternion(new THREE.Quaternion()),
      parentWorld: parent.getWorldQuaternion(new THREE.Quaternion()),
      parentLinear: new THREE.Matrix3().setFromMatrix4(parent.matrixWorld),
      position: bone.position.clone(),
    }
    bones.set(bone.name, rest)
    const c = canonicalBone(bone.name)
    if (c && !byCanonical.has(c)) byCanonical.set(c, rest)
  })
  const hips = byCanonical.get('hips')
  const hipsHeight = hips ? Math.max(0.01, hips.bone.getWorldPosition(new THREE.Vector3()).y - root0.y) : 1
  return { bones, byCanonical, hipsHeight }
}

/** How many of the 16 main body bones the shared animations drive a rig has (0..1), for the score sheet. */
export function coverage(rig: Rig): number {
  const wanted: Canonical[] = ['hips', 'spine', 'neck', 'head', 'upperArmL', 'lowerArmL', 'handL', 'upperArmR', 'lowerArmR', 'handR',
    'upperLegL', 'lowerLegL', 'footL', 'upperLegR', 'lowerLegR', 'footR']
  return wanted.filter((c) => rig.byCanonical.has(c)).length / wanted.length
}

/**
 * Re-aim a clip made for `source` at `target`. A bone with the same name and the same rest pose (one
 * shared rig) keeps its track as it is; a same-named bone that rests differently is retargeted. Otherwise each bone keeps the same turn away from its rest pose in
 * world space: target = parentRestT⁻¹ · parentRestS · key · restS⁻¹ · restT. The hips' movement is
 * carried through world space and scaled by hip height. Bones the target lacks are dropped.
 */
export function retargetClip(clip: THREE.AnimationClip, source: Rig, target: Rig): THREE.AnimationClip {
  const tracks: THREE.KeyframeTrack[] = []
  const q = new THREE.Quaternion()
  const v = new THREE.Vector3()
  for (const track of clip.tracks) {
    const dot = track.name.lastIndexOf('.')
    const boneName = track.name.slice(0, dot)
    const prop = track.name.slice(dot + 1)
    const same = target.bones.get(boneName)
    const was = source.bones.get(boneName)
    if (same && was && same.local.angleTo(was.local) < 1e-3 && same.parentWorld.angleTo(was.parentWorld) < 1e-3) {
      tracks.push(track.clone())
      continue
    }
    const c = canonicalBone(boneName)
    const from = c ? source.byCanonical.get(c) : undefined
    const to = c ? target.byCanonical.get(c) : undefined
    if (!c || !from || !to) continue
    if (prop === 'quaternion') {
      const left = to.parentWorld.clone().invert().multiply(from.parentWorld)
      const right = from.world.clone().invert().multiply(to.world)
      const values = Float32Array.from(track.values)
      for (let i = 0; i < values.length; i += 4) {
        q.fromArray(values, i).premultiply(left).multiply(right).normalize().toArray(values, i)
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${to.bone.name}.quaternion`, Array.from(track.times), Array.from(values)))
    } else if (prop === 'position' && c === 'hips') {
      const k = target.hipsHeight / source.hipsHeight
      const toLocal = to.parentLinear.clone().invert()
      const values = Float32Array.from(track.values)
      for (let i = 0; i < values.length; i += 3) {
        v.fromArray(values, i).sub(from.position).applyMatrix3(from.parentLinear).multiplyScalar(k)
        v.applyMatrix3(toLocal).add(to.position).toArray(values, i)
      }
      tracks.push(new THREE.VectorKeyframeTrack(`${to.bone.name}.position`, Array.from(track.times), Array.from(values)))
    }
  }
  return new THREE.AnimationClip(clip.name, clip.duration, tracks)
}
