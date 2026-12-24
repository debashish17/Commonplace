import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { coverage, retargetClip, rigOf } from './retarget'

function rig(names: { hips: string; arm: string }, armRest = new THREE.Quaternion()) {
  const root = new THREE.Group()
  const hips = new THREE.Bone()
  hips.name = names.hips
  hips.position.y = 1
  const arm = new THREE.Bone()
  arm.name = names.arm
  arm.quaternion.copy(armRest)
  hips.add(arm)
  root.add(hips)
  return root
}

describe('retargetClip', () => {
  const clip = new THREE.AnimationClip('wave', 1, [
    new THREE.QuaternionKeyframeTrack('upperarm_l.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 0.7071, 0.7071]),
    new THREE.VectorKeyframeTrack('pelvis.position', [0, 1], [0, 1, 0, 0, 1.2, 0]),
    new THREE.QuaternionKeyframeTrack('index_01_l.quaternion', [0], [0, 0, 0, 1]),
  ])
  const source = rigOf(rig({ hips: 'pelvis', arm: 'upperarm_l' }))

  it('keeps tracks as they are on the same rig', () => {
    const out = retargetClip(clip, source, source)
    expect(out.tracks.map((t) => t.name)).toEqual(['upperarm_l.quaternion', 'pelvis.position'])
  })

  it('renames to the target bones, corrects the rest pose and scales the hips', () => {
    const rest = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2)
    const targetRoot = rig({ hips: 'mixamorig:Hips', arm: 'mixamorig:LeftArm' }, rest)
    ;(targetRoot.children[0] as THREE.Bone).position.y = 0.5
    const out = retargetClip(clip, source, rigOf(targetRoot))
    expect(out.tracks.map((t) => t.name)).toEqual(['mixamorig:LeftArm.quaternion', 'mixamorig:Hips.position'])
    const first = new THREE.Quaternion().fromArray(out.tracks[0].values, 0)
    expect(first.angleTo(rest)).toBeLessThan(1e-3) // float32 keys; the source's rest pose lands on the target's
    expect(out.tracks[1].values[4]).toBeCloseTo(0.6, 5) // 1.2 at half the hip height
  })

  it('measures how much of the body a rig exposes', () => {
    expect(coverage(source)).toBeCloseTo(2 / 16)
  })
})

describe('retargetClip across differently oriented rigs', () => {
  it('keeps the world-space turn when the target bone is rotated at rest', () => {
    // Source arm rests at identity; target arm rests turned 90° about z. A key that turns the source arm
    // 90° about x (world) must turn the target arm 90° about world x as well.
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2)
    const rest = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2)
    const source = rigOf(rig({ hips: 'pelvis', arm: 'upperarm_l' }))
    const targetRoot = rig({ hips: 'Hips', arm: 'LeftArm' }, rest)
    const target = rigOf(targetRoot)
    const clip = new THREE.AnimationClip('t', 1, [new THREE.QuaternionKeyframeTrack('upperarm_l.quaternion', [0], turn.toArray())])
    const out = retargetClip(clip, source, target)
    const local = new THREE.Quaternion().fromArray(out.tracks[0].values, 0)
    const worldDelta = local.clone().multiply(rest.clone().invert()) // parent is identity
    expect(worldDelta.angleTo(turn)).toBeLessThan(1e-3)
  })
})

describe('retargetClip with the same bone names but a different rest pose', () => {
  it('does not copy the track as is', () => {
    const rest = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2)
    const source = rigOf(rig({ hips: 'pelvis', arm: 'upperarm_l' }))
    const target = rigOf(rig({ hips: 'pelvis', arm: 'upperarm_l' }, rest))
    const clip = new THREE.AnimationClip('t', 1, [new THREE.QuaternionKeyframeTrack('upperarm_l.quaternion', [0], [0, 0, 0, 1])])
    const out = retargetClip(clip, source, target)
    expect(new THREE.Quaternion().fromArray(out.tracks[0].values, 0).angleTo(rest)).toBeLessThan(1e-3)
  })
})
