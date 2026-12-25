/**
 * One name per humanoid bone, whatever the rig calls it, so the shared animations can drive any
 * candidate character (M2 trial). Handles Unreal-style (pelvis, spine_01, upperarm_l), Mixamo-style
 * (mixamorig:LeftUpLeg) and Blender-style (upper_arm.L, thigh.R) names.
 */
export type Canonical =
  | 'hips' | 'spine' | 'chest' | 'upperChest' | 'neck' | 'head'
  | `${'shoulder' | 'upperArm' | 'lowerArm' | 'hand' | 'upperLeg' | 'lowerLeg' | 'foot' | 'toes'}${'L' | 'R'}`

type Side = 'L' | 'R' | null

function sideOf(raw: string): { side: Side; rest: string } {
  let s = raw
  let side: Side = null
  const tests: [RegExp, Side][] = [
    [/^left/, 'L'], [/^right/, 'R'],
    [/(^|[_.\s-])l$/, 'L'], [/(^|[_.\s-])r$/, 'R'],
    [/^l[_.\s-]/, 'L'], [/^r[_.\s-]/, 'R'],
    [/left$/, 'L'], [/right$/, 'R'],
  ]
  for (const [re, which] of tests) {
    if (re.test(s)) {
      side = which
      s = s.replace(re, '')
      break
    }
  }
  return { side, rest: s.replace(/[^a-z0-9]/g, '') }
}

/** The canonical name of a rig's bone, or null for bones we do not drive (fingers, twist, IK). */
export function canonicalBone(name: string): Canonical | null {
  const lower = name.toLowerCase().replace(/^.*[:|]/, '').replace(/^(def|org|mch|bip0?1|armature)[_.\s-]*/, '')
  if (/twist|ik|pole|target|roll|end$|_end|nub|corrective|helper|thumb|index|middle|ring|pinky|finger|eye|jaw|tongue|teeth|brow|lid/.test(lower)) return null
  const { side, rest } = sideOf(lower)
  const sided = (base: 'shoulder' | 'upperArm' | 'lowerArm' | 'hand' | 'upperLeg' | 'lowerLeg' | 'foot' | 'toes'): Canonical | null =>
    side ? (`${base}${side}` as Canonical) : null
  if (!side) {
    if (/^(hips|pelvis|hip)$/.test(rest)) return 'hips'
    if (/^(spine|spine0?1|spine1|torso)$/.test(rest)) return 'spine'
    if (/^(chest|spine0?2|spine2)$/.test(rest)) return 'chest'
    if (/^(upperchest|spine0?3|spine3)$/.test(rest)) return 'upperChest'
    if (/^(neck|neck0?1)$/.test(rest)) return 'neck'
    if (/^head$/.test(rest)) return 'head'
    return null
  }
  if (/^(shoulder|clavicle)$/.test(rest)) return sided('shoulder')
  if (/^(upperarm|arm)$/.test(rest)) return sided('upperArm')
  if (/^(lowerarm|forearm)$/.test(rest)) return sided('lowerArm')
  if (/^(hand|wrist)$/.test(rest)) return sided('hand')
  if (/^(upperleg|upleg|thigh)$/.test(rest)) return sided('upperLeg')
  if (/^(lowerleg|leg|calf|shin)$/.test(rest)) return sided('lowerLeg')
  if (/^(foot|ankle)$/.test(rest)) return sided('foot')
  if (/^(toes?|toebase|ball)$/.test(rest)) return sided('toes')
  return null
}
