import * as THREE from 'three'

/**
 * The joints of a person, worked out in the body's own frame (metres; x to their left, y up, z the
 * way they look), and arms and legs bent to where a hand or a foot belongs. The moves know nothing
 * of the chair and the table; this is what keeps hands on the table and feet on the floor.
 */
export const SIDES = ['Left', 'Right'] as const
const NAMES = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
  ...SIDES.flatMap((s) => [`${s}Shoulder`, `${s}Arm`, `${s}ForeArm`, `${s}Hand`, `${s}UpLeg`, `${s}Leg`, `${s}Foot`, `${s}ToeBase`, `${s}Toe_End`])]
/** The joints a trunk is measured at (measure.html), from the hips up. */
const TRUNK = ['Hips', 'Spine', 'Spine1', 'Spine2']
const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']
/** Metres of hand below its bones: the palm, and the joints of the fingers and of the thumb. */
const PALM = 0.031, FINGER = [0.016, 0.014, 0.011, 0.008], THUMB = [0.02, 0.018, 0.013, 0.009]

export type Side = (typeof SIDES)[number]
export type Joint = { bone: THREE.Object3D; parent: Joint | null; at: THREE.Vector3; turn: THREE.Quaternion }
type Finger = Joint & { open: THREE.Quaternion; thick: number }
/** A hand held out flat, as the body was made: how it is turned, where its fingers and its back point. */
type Flat = { turn: THREE.Quaternion; frame: THREE.Quaternion }
type Bend = {
  /** Which way the middle joint points, instead of the way it does. */
  pole?: THREE.Vector3
  /** Whether the middle joint is fine there. It swings until it is: up on the left for 1, up on the right for -1. */
  clear?: (middle: THREE.Vector3) => boolean
  swing?: 1 | -1
}

const line = new THREE.Vector3(), side = new THREE.Vector3(), over = new THREE.Vector3(), middle = new THREE.Vector3(), end = new THREE.Vector3()
const from = new THREE.Vector3(), to = new THREE.Vector3(), lowerWay = new THREE.Vector3(), up = new THREE.Vector3(), tip = new THREE.Vector3()
const swing = new THREE.Quaternion(), kept = new THREE.Quaternion(), basis = new THREE.Matrix4()
const { clamp, lerp } = THREE.MathUtils
/** The turn that takes z to `ahead` and y as near to `up` as goes. */
function facing(ahead: THREE.Vector3, up: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  side.crossVectors(up, ahead).normalize()
  over.crossVectors(ahead, side).normalize()
  return out.setFromRotationMatrix(basis.makeBasis(side, over, to.copy(ahead).normalize()))
}

export class Joints {
  private readonly all = new Map<string, Joint>()
  private readonly order: Joint[] = []
  private readonly base = { at: new THREE.Vector3(), turn: new THREE.Quaternion() }
  /** The bones' own unit, in metres. */
  readonly unit: number = 1
  /** Metres from the floor to the ankles, the balls of the feet and the toes, standing (it differs with the shoes), and how the feet are turned then. */
  readonly ankle: number
  /** Metres from the hip over the knee to the ankle. */
  readonly leg: number
  private readonly ball: number
  private readonly toes: number
  readonly feet: Record<Side, THREE.Quaternion>
  readonly fingers: Record<Side, Finger[]>
  private readonly flat: Record<Side, Flat>
  private readonly lower: Joint[]

  constructor(model: THREE.Object3D) {
    model.updateWorldMatrix(true, true)
    for (const name of NAMES) {
      const bone = model.getObjectByName(name)
      if (!bone) continue
      let up = bone.parent
      while (up && !this.order.some((j) => j.bone === up)) up = up.parent
      const joint: Joint = { bone, parent: this.order.find((j) => j.bone === up) ?? null, at: new THREE.Vector3(), turn: new THREE.Quaternion() }
      this.all.set(name, joint)
      this.order.push(joint)
    }
    const above = this.order[0]?.bone.parent
    if (above) {
      const size = new THREE.Vector3()
      new THREE.Matrix4().copy(model.matrixWorld).invert().multiply(above.matrixWorld).decompose(this.base.at, this.base.turn, size)
      this.unit = size.x
    }
    this.read()
    this.ankle = this.of('LeftFoot').at.y
    this.leg = this.of('LeftUpLeg').at.distanceTo(this.of('LeftLeg').at) + this.of('LeftLeg').at.distanceTo(this.of('LeftFoot').at)
    this.ball = this.of('LeftToeBase').at.y
    this.toes = this.of('LeftToe_End').at.y
    this.lower = ['Hips', ...SIDES.flatMap((s) => [`${s}UpLeg`, `${s}Leg`, `${s}Foot`, `${s}ToeBase`, `${s}Toe_End`])].map((name) => this.of(name))
    this.feet = { Left: this.of('LeftFoot').turn.clone(), Right: this.of('RightFoot').turn.clone() }
    const fingersOf = (s: Side) => FINGERS.flatMap((name) => {
      let parent = this.of(`${s}Hand`)
      return [1, 2, 3, 4].map((n, i): Finger => {
        const bone = model.getObjectByName(`${s}Hand${name}${n}`)!
        const joint = { bone, parent, at: new THREE.Vector3(), turn: new THREE.Quaternion(), open: bone.quaternion.clone(), thick: (name === 'Thumb' ? THUMB : FINGER)[i] }
        parent = joint
        return joint
      })
    })
    this.fingers = { Left: fingersOf('Left'), Right: fingersOf('Right') }
    const flatOf = (s: Side): Flat => {
      this.follow(this.fingers[s])
      const hand = this.of(`${s}Hand`), knuckle = (name: string) => this.fingers[s][FINGERS.indexOf(name) * 4].at
      const ahead = new THREE.Vector3().subVectors(knuckle('Middle'), hand.at)
      const back = new THREE.Vector3().crossVectors(ahead, new THREE.Vector3().subVectors(knuckle('Index'), knuckle('Pinky')))
      if (back.y < 0) back.negate()
      return { turn: hand.turn.clone(), frame: facing(ahead, back, new THREE.Quaternion()).invert() }
    }
    this.flat = { Left: flatOf('Left'), Right: flatOf('Right') }
  }

  of(name: string): Joint {
    return this.all.get(name)!
  }

  /** Where the joints are, now that the bones have moved. */
  read(): void {
    this.follow(this.order)
  }
  /** Where these are, the parents first. */
  follow(joints: Joint[]): void {
    for (const j of joints) {
      const up = j.parent ?? this.base
      j.at.copy(j.bone.position).multiplyScalar(this.unit).applyQuaternion(up.turn).add(up.at)
      j.turn.multiplyQuaternions(up.turn, j.bone.quaternion)
    }
  }

  /** Turns a joint to `turn` in the body's frame. */
  set(j: Joint, turn: THREE.Quaternion): void {
    j.turn.copy(turn)
    j.bone.quaternion.copy((j.parent ?? this.base).turn).invert().multiply(j.turn)
  }

  /** How high an ankle has to be for its foot, turned as it is, not to be in the floor. */
  onFloor(s: Side): number {
    const foot = this.of(`${s}Foot`).at.y
    return Math.max(this.ankle, this.ball + foot - this.of(`${s}ToeBase`).at.y, this.toes + foot - this.of(`${s}Toe_End`).at.y)
  }

  /**
   * Bends the knees of legs that would be in the floor: moves blended into each other do not keep
   * to it. `push` moves a foot out of what stands there.
   */
  ground(push?: (foot: THREE.Vector3, s: Side) => void): void {
    this.follow(this.lower)
    for (const s of SIDES) {
      const foot = this.of(`${s}Foot`)
      up.copy(foot.at).setY(Math.max(foot.at.y, this.onFloor(s) - 0.008))
      push?.(up, s)
      if (up.distanceToSquared(foot.at) > 4e-6) this.bend(this.of(`${s}UpLeg`), this.of(`${s}Leg`), foot, up)
    }
  }

  /** How a hand is turned with its fingers pointing along `ahead` and its back along `back`. */
  hand(s: Side, ahead: THREE.Vector3, back: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
    return facing(ahead, back, out).multiply(this.flat[s].frame).multiply(this.flat[s].turn)
  }

  /** Straightens the fingers of a hand: 0 leaves them, 1 lays them flat. */
  open(s: Side, much: number): void {
    for (const f of this.fingers[s]) f.bone.quaternion.slerp(f.open, much)
  }

  /**
   * How much higher than `goal` the hand has to be for nothing of it to be inside something:
   * `surface` is the height of what lies under a point. The hand must be turned as it will be.
   */
  over(s: Side, goal: THREE.Vector3, surface: (x: number, z: number) => number): number {
    const hand = this.of(`${s}Hand`)
    this.follow(this.fingers[s])
    let higher = surface(goal.x, goal.z) + PALM - goal.y
    for (const f of this.fingers[s]) {
      const [x, y, z] = [goal.x + f.at.x - hand.at.x, goal.y + f.at.y - hand.at.y, goal.z + f.at.z - hand.at.z]
      higher = Math.max(higher, surface(x, z) + f.thick - y)
    }
    return Math.max(0, higher)
  }

  /** How far a point is behind the front of the person's own trunk (`trunk`: see BodyInfo); less than 0 before it, and beside it. */
  inTrunk(p: THREE.Vector3, trunk: number[][]): number {
    let i = 0
    while (i < TRUNK.length - 2 && this.of(TRUNK[i + 1]).at.y <= p.y) i += 1
    const [a, b] = [this.of(TRUNK[i]).at, this.of(TRUNK[i + 1]).at]
    const k = clamp((p.y - a.y) / (b.y - a.y), 0, 1), mid = (n: 0 | 1) => lerp(trunk[i][n], trunk[i + 1][n], k)
    const x = (p.x - lerp(a.x, b.x, k)) / mid(1)
    return Math.abs(x) < 1 ? lerp(a.z, b.z, k) + mid(0) * Math.sqrt(1 - x * x) - p.z : -Infinity
  }
  /** How much further forward than `goal` a hand has to be for nothing of it to be in the trunk. */
  before(s: Side, goal: THREE.Vector3, trunk: number[][]): number {
    const hand = this.of(`${s}Hand`)
    this.follow(this.fingers[s])
    let further = this.inTrunk(goal, trunk) + PALM
    for (const f of this.fingers[s]) further = Math.max(further, this.inTrunk(tip.copy(goal).add(f.at).sub(hand.at), trunk) + f.thick)
    return Math.max(0, further)
  }

  /** Leans the trunk back by `angle`, the head by less: they go on looking ahead. */
  lean(angle: number): void {
    ;[['Spine', -1 / 3], ['Spine1', -1 / 3], ['Spine2', -1 / 3], ['Neck', 0.3], ['Head', 0.4]].forEach(([name, share]) => {
      const j = this.of(name as string)
      this.follow([j])
      this.set(j, swing.setFromAxisAngle(LEFT, angle * (share as number)).multiply(j.turn))
    })
    this.read()
  }

  /**
   * Bends the limb from `a` over `b` to `c`, so that `c` comes to `goal`, as far as it reaches,
   * and stays turned as it is.
   */
  bend(a: Joint, b: Joint, c: Joint, goal: THREE.Vector3, { pole, clear, swing: way = 1 }: Bend = {}): void {
    const upper = a.at.distanceTo(b.at), lower = b.at.distanceTo(c.at)
    line.subVectors(goal, a.at)
    const far = clamp(line.length(), Math.abs(upper - lower) + 1e-3, upper + lower - 1e-3)
    line.normalize()
    if (pole) side.copy(pole)
    else side.subVectors(b.at, a.at)
    side.addScaledVector(line, -side.dot(line))
    if (side.lengthSq() < 1e-8) side.set(0, 0, 1).addScaledVector(line, -line.z)
    side.normalize()
    over.crossVectors(line, side).multiplyScalar(way)
    const along = (upper * upper + far * far - lower * lower) / (2 * far)
    const out = Math.sqrt(Math.max(0, upper * upper - along * along))
    const swung = (angle: number) => middle.copy(a.at).addScaledVector(line, along).addScaledVector(side, out * Math.cos(angle)).addScaledVector(over, out * Math.sin(angle))
    swung(0)
    if (clear && !clear(middle)) {
      let low = 0, high = 2.4
      for (let i = 0; i < 8; i += 1) {
        const angle = (low + high) / 2
        if (clear(swung(angle))) high = angle
        else low = angle
      }
      swung(high)
    }
    end.copy(a.at).addScaledVector(line, far)

    kept.copy(c.turn)
    lowerWay.subVectors(c.at, b.at).normalize()
    swing.setFromUnitVectors(from.subVectors(b.at, a.at).normalize(), to.subVectors(middle, a.at).normalize())
    lowerWay.applyQuaternion(swing)
    this.set(a, swing.multiply(a.turn))
    // the lower part comes along with the upper one, and then turns to the end
    b.turn.multiplyQuaternions(a.turn, b.bone.quaternion)
    swing.setFromUnitVectors(lowerWay, to.subVectors(end, middle).normalize())
    this.set(b, swing.multiply(b.turn))
    b.at.copy(middle)
    c.at.copy(end)
    this.set(c, kept)
  }
}
const LEFT = new THREE.Vector3(1, 0, 0)
