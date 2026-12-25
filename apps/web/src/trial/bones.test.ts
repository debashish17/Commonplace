import { describe, expect, it } from 'vitest'
import { canonicalBone } from './bones'

describe('canonicalBone', () => {
  it('reads Unreal-style names', () => {
    expect(canonicalBone('pelvis')).toBe('hips')
    expect(canonicalBone('spine_01')).toBe('spine')
    expect(canonicalBone('spine_03')).toBe('upperChest')
    expect(canonicalBone('clavicle_l')).toBe('shoulderL')
    expect(canonicalBone('upperarm_r')).toBe('upperArmR')
    expect(canonicalBone('lowerarm_l')).toBe('lowerArmL')
    expect(canonicalBone('thigh_r')).toBe('upperLegR')
    expect(canonicalBone('calf_l')).toBe('lowerLegL')
    expect(canonicalBone('ball_r')).toBe('toesR')
  })

  it('reads Mixamo-style names', () => {
    expect(canonicalBone('mixamorig:Hips')).toBe('hips')
    expect(canonicalBone('mixamorig:Spine2')).toBe('chest')
    expect(canonicalBone('mixamorig:LeftUpLeg')).toBe('upperLegL')
    expect(canonicalBone('mixamorig:LeftLeg')).toBe('lowerLegL')
    expect(canonicalBone('mixamorig:RightForeArm')).toBe('lowerArmR')
    expect(canonicalBone('mixamorig:RightArm')).toBe('upperArmR')
    expect(canonicalBone('mixamorig:LeftToeBase')).toBe('toesL')
  })

  it('reads Blender-style names', () => {
    expect(canonicalBone('upper_arm.L')).toBe('upperArmL')
    expect(canonicalBone('forearm.R')).toBe('lowerArmR')
    expect(canonicalBone('thigh.L')).toBe('upperLegL')
    expect(canonicalBone('shin.R')).toBe('lowerLegR')
    expect(canonicalBone('DEF-spine.001')).toBe(null) // numbered Rigify spine pieces are not guessed
  })

  it('skips fingers, twist and helper bones', () => {
    expect(canonicalBone('index_01_l')).toBe(null)
    expect(canonicalBone('upperarm_twist_01_l')).toBe(null)
    expect(canonicalBone('mixamorig:LeftHandThumb1')).toBe(null)
    expect(canonicalBone('ik_foot_root')).toBe(null)
  })
})
