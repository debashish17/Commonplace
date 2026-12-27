import * as THREE from 'three'
import { CHAIRS, IDLE_VARIANTS, PEOPLE, SEATED, SIT_WAVE, chairAt, clipFor, handsOn, hipsScale, intoSeat, outOfSeat, stepBack, type BodyInfo, type ChairSpec, type Seat, type SeatTable } from '@office/shared'
import { Joints, SIDES } from './limbs'
import { ahead01, type Sitter } from './seating'

/** What somebody does, read every frame. `sitter`: how far they are onto their seat. */
export type Motion = { pose: string; speed: number; action?: string; emote?: string; talking?: boolean; sitter?: Sitter }

/** Starting and stopping blend a little longer than the rest, so walking eases in and out. */
const FADE = 0.3, FADE_MOVE = 0.42
/** Metres between the wrists when the palms of a clap meet. */
const CLAP_TOUCH = 0.05
const CLAPS: ReadonlySet<string> = new Set(['clap', 'sit_clap'])
const MOVING = new Set(['idle', 'talk', 'walk_m', 'walk_f'])
const SECONDS = new Map(PEOPLE.moves.flatMap((m) => m.clips.map((c) => [c.name, c.seconds] as const)))
/** The part of these moves in which the hips go down, or up: what comes before and after is standing or sitting still. */
const SIT_DOWN = { clip: 'sit_down', from: 0.25, to: 2 }, STAND_UP = { clip: 'stand_up', from: 0.3, to: 1.8 }

const SINK = 0.025          // metres somebody sinks into a seat
const { clamp, lerp, smoothstep } = THREE.MathUtils

/** All moves with the hips' travel scaled to each body, made once per body. */
const fitted = new Map<string, Map<string, THREE.AnimationClip>>()
export function clipsFor(body: BodyInfo, source: THREE.AnimationClip[]): Map<string, THREE.AnimationClip> {
  let clips = fitted.get(body.id)
  if (clips) return clips
  const k = hipsScale(body)
  clips = new Map()
  for (const clip of source) {
    const c = clip.clone()
    for (const t of c.tracks) if (t.name === 'Hips.position') t.values = t.values.map((v) => v * k)
    clips.set(c.name, c)
  }
  const wave = seatedWave(clips)
  if (wave) clips.set(wave.name, wave)
  fitted.set(body.id, clips)
  return clips
}

/**
 * Waving on a chair: the arm of somebody who waves on their feet on somebody who sits. The wave
 * plays once, the sitting going on under it as long. Standing, the arm starts and ends hanging at
 * the side; sitting, it lies on the table or in the lap, so it goes up from where it lies straight
 * into the waving and comes back there, not down past the chair first.
 */
function seatedWave(clips: Map<string, THREE.AnimationClip>): THREE.AnimationClip | null {
  const sit = clips.get('sit_idle'), wave = clips.get('wave')
  if (!sit || !wave) return null
  const arm = (t: THREE.KeyframeTrack) => /^Right(Shoulder|Arm|ForeArm|Hand)/.test(t.name)
  const times = Math.ceil(wave.duration / sit.duration)
  const again = (t: THREE.KeyframeTrack) => {
    const c = t.clone(), { length } = t.times
    c.times = Float32Array.from({ length: length * times }, (_, i) => t.times[i % length] + sit.duration * Math.floor(i / length))
    c.values = Float32Array.from({ length: t.values.length * times }, (_, i) => t.values[i % t.values.length])
    return c
  }
  // how much of the wave there is: none until the arm is on its way up, all while it waves, none
  // again once it is on its way down (seconds of the wave as baked)
  const d = wave.duration
  const much = (t: number) => THREE.MathUtils.smoothstep(t, 0.3, 1.05) * (1 - THREE.MathUtils.smoothstep(t, d - 1.05, d - 0.3))
  const blend = (track: THREE.KeyframeTrack): THREE.KeyframeTrack => {
    const own = sit.tracks.find((t) => t.name === track.name)
    if (!own || !(track instanceof THREE.QuaternionKeyframeTrack)) return track
    type Sampled = THREE.KeyframeTrack & { createInterpolant(): THREE.Interpolant }
    const from = (own as Sampled).createInterpolant(), to = (track as Sampled).createInterpolant()
    const a = new THREE.Quaternion(), b = new THREE.Quaternion()
    const values = new Float32Array(track.times.length * 4)
    track.times.forEach((t, i) => {
      a.fromArray(from.evaluate(t % sit.duration) as Float32Array)
      b.fromArray(to.evaluate(t) as Float32Array)
      a.slerp(b, much(t)).toArray(values, i * 4)
    })
    return new THREE.QuaternionKeyframeTrack(track.name, Array.from(track.times), Array.from(values))
  }
  return new THREE.AnimationClip(SIT_WAVE, d, [...sit.tracks.filter((t) => !arm(t)).map(again), ...wave.tracks.filter(arm).map(blend)])
}

type Playing = { name: string; action: THREE.AnimationAction; hips: THREE.Interpolant | null }
/** A bone as the moves left it, before it was fitted. */
type Raw = { bone: THREE.Object3D; turn: THREE.Quaternion; at: THREE.Vector3 }

const goal = new THREE.Vector3(), rest = new THREE.Vector3(), free = new THREE.Vector3()
const way = new THREE.Vector3(), level = new THREE.Vector3(), turn = new THREE.Quaternion(), laid = new THREE.Quaternion()

/**
 * A person's moves (roadmap M2, M9): the one that fits what they do, blended into the next, and on
 * a seat the body fitted to the chair and the table: on the cushion, feet on the floor, hands on
 * the table or the keys, nothing through anything.
 */
export class Moves {
  private readonly mixer: THREE.AnimationMixer
  private readonly joints: Joints
  private readonly step: number
  private readonly raw: Raw[]
  private touched = false
  private playing: Playing | null = null
  private readonly idle = { since: 0, variant: '', until: 0, next: 10 + Math.random() * 10 }
  /** How far the trunk leans back just now, over what the moves do, radians. */
  private leaning = 0
  /** Until then the hips keep to the newest move's place: the moves onto a chair and on it start half a metre apart. */
  private placed = 0
  /** The closest the wrists have come in the clap playing now, metres. */
  private clapped = Infinity

  constructor(private readonly model: THREE.Object3D, private readonly body: BodyInfo, private readonly clips: Map<string, THREE.AnimationClip>) {
    this.mixer = new THREE.AnimationMixer(model)
    this.joints = new Joints(model)
    this.step = stepBack(hipsScale(body))
    const names = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', ...SIDES.flatMap((s) => [`${s}Arm`, `${s}ForeArm`, `${s}Hand`, `${s}UpLeg`, `${s}Leg`, `${s}Foot`])]
    const fitted = [...names.map((n) => this.joints.of(n)), ...SIDES.flatMap((s) => this.joints.fingers[s])]
    this.raw = fitted.map(({ bone }) => ({ bone, turn: new THREE.Quaternion(), at: new THREE.Vector3() }))
  }

  /** `dt` seconds on; `now`: seconds on a running clock. */
  update(dt: number, now: number, motion: Motion): void {
    // The mixer writes only what has changed: give it back what it wrote.
    if (this.touched) for (const r of this.raw) { r.bone.quaternion.copy(r.turn); r.bone.position.copy(r.at) }
    this.touched = false
    this.choose(now, motion)
    this.mixer.update(dt)
    const sitter = motion.sitter?.seat ? motion.sitter : null
    if (sitter && sitter.at >= 1) this.placed = now + 0.5
    for (const r of this.raw) { r.turn.copy(r.bone.quaternion); r.at.copy(r.bone.position) }
    this.touched = true
    if (now <= this.placed) this.place(sitter?.at ?? 0)
    if (sitter && sitter.at > 1) this.fit(sitter.seat!, sitter.at, dt)
    else this.stand(sitter)
    if (sitter && sitter.at < 1) this.hold(sitter)
    if (sitter && sitter.at < 2) this.tuck(sitter)
    this.clap()
  }

  stop(): void {
    this.mixer.stopAllAction()
    this.mixer.uncacheRoot(this.model)
    this.playing = null
  }

  private choose(now: number, { pose, speed, action = '', emote = '', talking = false, sitter }: Motion): void {
    const at = sitter?.seat ? sitter.at : 0
    let clip: string, rate = 1, time: number | null = null
    if (at >= 1 && at < 2) {
      const move = sitter!.rising ? STAND_UP : SIT_DOWN
      clip = move.clip
      time = lerp(move.from, move.to, sitter!.rising ? 2 - at : at - 1)
    } else if (at >= 2) {
      // hands to the keys only once they are at them
      const doing = action === 'type' && at > 2.9 && !sitter!.rising ? 'type' : 'sit'
      ;({ clip, rate } = clipFor(this.body, 'stand', 0, doing, sitter!.rising ? '' : emote, talking))
    } else if (sitter?.seat) ({ clip, rate } = clipFor(this.body, sitter.walks ? 'walk' : 'stand', sitter.speed, '', '', false))
    else ({ clip, rate } = clipFor(this.body, pose, speed, SEATED.has(action) ? '' : action, emote, talking))

    // Standing still a while: now and then an idle variation, then back to the idle.
    const id = this.idle
    if (clip === 'idle' && !sitter?.seat) {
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

    const before = this.playing
    if (before?.name !== clip) {
      const next = this.clips.get(clip) ?? this.clips.get('idle')
      if (next) {
        const a = this.mixer.clipAction(next)
        const fade = before && MOVING.has(before.name) && MOVING.has(clip) ? FADE_MOVE : FADE
        a.reset().setEffectiveWeight(1).fadeIn(before ? fade : 0).play()
        before?.action.fadeOut(fade)
        const track = next.tracks.find((t) => t.name === 'Hips.position') as (THREE.KeyframeTrack & { createInterpolant(): THREE.Interpolant }) | undefined
        this.playing = { name: clip, action: a, hips: track?.createInterpolant() ?? null }
      }
    }
    if (!this.playing) return
    // sitting down and getting up go as far as the person has got, not by the clock
    this.playing.action.timeScale = time === null ? rate : 0
    if (time !== null) this.playing.action.time = time
  }

  /** The hips over the point the newest move has them at, however much of the last one is still in it. */
  private place(at: number): void {
    const hips = this.joints.of('Hips').bone
    const [x, , z] = (this.playing?.hips?.evaluate(this.playing.action.time) as unknown as Float32Array | undefined) ?? [0, 0, 0]
    hips.position.x = x
    hips.position.z = z - (at >= 1 ? (this.step * ahead01(at)) / this.joints.unit : 0)
  }

  /** On their feet: none of them in the floor, nor on the way to a seat in what stands there. */
  private stand(sitter: Sitter | null): void {
    const j = this.joints
    if (!sitter) return j.ground()
    // they turn before the seat upright, with their feet on the floor and together: in mid-stride a knee would swing into the table
    const { at, turns } = sitter, still = smoothstep(at, turns - 0.18, turns + 0.02) * (1 - smoothstep(at, (1 + turns) / 2, 1))
    if (still) {
      j.read()
      const short = SIDES.map((s) => j.ankle + 0.992 * j.leg - j.of(`${s}UpLeg`).at.y)
      j.of('Hips').bone.position.y += (still * Math.max(0, Math.min(...short))) / j.unit
    }
    j.ground((foot, s) => {
      if (still) {
        const joint = j.of(`${s}Foot`)
        j.set(joint, turn.copy(joint.turn).slerp(j.feet[s], still))
        foot.lerp(rest.set(s === 'Left' ? 0.1 : -0.1, j.ankle, j.of('Hips').at.z + 0.03), still)
      }
      this.beside(sitter, foot)
    })
  }

  /** A hand on the chair while they pull it out, or push it back in, on their way round it. */
  private hold(sitter: Sitter): void {
    const j = this.joints, seat = sitter.seat!, chair = CHAIRS[seat.part], at = sitter.round
    const much = smoothstep(at, 0.04, 0.14) * (1 - smoothstep(at, 0.5, 0.66))
    if (!chair.hold || !much) return
    j.read()
    const c = chairAt(seat.way, at), frame = { x: 0, z: c.z, facing: c.turn }
    const me = { ...intoSeat(seat, sitter), facing: sitter.facing - seat.facing }
    // going round it on its left they have it to their right, and the other way round coming back
    const s = (seat.way.side > 0) === sitter.rising ? 'Left' : 'Right'
    const [arm, elbow, hand] = [j.of(`${s}Arm`), j.of(`${s}ForeArm`), j.of(`${s}Hand`)]
    const p = intoSeat(me, outOfSeat(frame, { x: chair.hold.x * clamp(intoSeat(frame, me).x / 0.2, -1, 1), z: chair.hold.z }))
    // over the top of a high back, down onto a low one
    const dip = lerp(1.1, 0.15, smoothstep(chair.hold.y, 0.75, 1.1))
    way.set(p.x - arm.at.x, 0, p.z - arm.at.z).normalize().multiplyScalar(Math.cos(dip)).setY(-Math.sin(dip))
    goal.set(p.x, chair.hold.y + 0.035, p.z).addScaledVector(way, -0.09)
    const reach = arm.at.distanceTo(elbow.at) + elbow.at.distanceTo(hand.at)
    const near = much * (1 - smoothstep(goal.distanceTo(arm.at), reach * 1.1, reach * 1.35))
    if (!near) return
    j.lean(-0.3 * near * smoothstep(goal.distanceTo(arm.at), reach * 0.85, reach * 1.05))
    goal.lerpVectors(hand.at, goal, near)
    j.set(hand, turn.copy(hand.turn).slerp(j.hand(s, way, UP, laid), near))
    goal.y += near * j.over(s, goal, (x, z) => {
      const q = intoSeat(frame, outOfSeat(me, { x, z }))
      return Math.abs(q.x) < 0.23 && Math.abs(q.z - chair.hold!.z) < 0.05 ? chair.hold!.y - 0.02 : -Infinity
    })
    j.bend(arm, elbow, hand, goal)
  }

  /**
   * Clapping: the moves bring the hands within about 8 cm and no closer, and on a body wider than
   * the one they were made on not that close. The arms close in by as much as the hands miss by,
   * measured over the clap so far, so that the palms meet on every body.
   */
  private clap(): void {
    const p = this.playing
    if (!p || !CLAPS.has(p.name)) { this.clapped = Infinity; return }
    const much = p.action.getEffectiveWeight()
    if (!much) return
    const j = this.joints
    j.read()
    const [left, right] = [j.of('LeftHand'), j.of('RightHand')]
    this.clapped = Math.min(this.clapped, left.at.distanceTo(right.at))
    const close = (much * Math.max(0, this.clapped - CLAP_TOUCH)) / 2
    if (close < 1e-3) return
    level.addVectors(left.at, right.at).multiplyScalar(0.5)
    for (const s of SIDES) {
      const [arm, elbow, hand] = [j.of(`${s}Arm`), j.of(`${s}ForeArm`), j.of(`${s}Hand`)]
      goal.copy(hand.at).addScaledVector(way.subVectors(level, hand.at).normalize(), close)
      j.bend(arm, elbow, hand, goal)
    }
  }

  /** Feet stay out of the chair they walk round. Between a sofa and its table they stay out of both, by the nearer way: past the front of the sofa or past its end. */
  private beside(sitter: Sitter, foot: THREE.Vector3): void {
    const seat = sitter.seat!, chair = CHAIRS[seat.part], { table } = seat, { side, end } = seat.way
    const me = { ...intoSeat(seat, sitter), facing: sitter.facing - seat.facing }
    const p = outOfSeat(me, foot)
    if (chair.moves) {
      const c = chairAt(seat.way, sitter.round), off = Math.hypot(p.x, p.z - c.z), room = Math.min(chair.round - 0.16, chair.hips + this.step - 0.02)
      if (off >= room || off < 0.01) return
      p.x *= room / off
      p.z = c.z + (p.z - c.z) * (room / off)
    } else {
      const front = chair.front! + 0.1 - p.z, past = (end - p.x) * side + 0.1
      if (front > 0 && past > 0) {
        if (front <= past) p.z += front
        else p.x += side * past
      }
      // shins do not fit through the edge of a low table
      if (table && p.x > table.from - 0.08 && p.x < table.to + 0.08) p.z = Math.min(p.z, Math.max(chair.front! + 0.1, edgeOf(table, p.x) - 0.09))
    }
    const q = intoSeat(me, p)
    foot.x = q.x
    foot.z = q.z
  }

  /** On the way to the seat, and down on it, arms stay on this side of the table or over it, not in it. */
  private tuck(sitter: Sitter): void {
    const j = this.joints, { table } = sitter.seat!
    if (!table || !this.near(sitter)) return
    const me = { ...intoSeat(sitter.seat!, sitter), facing: sitter.facing - sitter.seat!.facing }
    j.read()
    /** Metres somewhere is too far over the table for its height. */
    const over = (p: THREE.Vector3, room: number) => {
      const s = outOfSeat(me, p)
      return Math.max(0, s.z + room - edgeOf(table, s.x)) * (1 - smoothstep(p.y, table.top + 0.04, table.top + 0.16)) * smoothstep(p.y, table.under - 0.16, table.under - 0.04)
    }
    for (const s of SIDES) {
      const [arm, elbow, hand] = [j.of(`${s}Arm`), j.of(`${s}ForeArm`), j.of(`${s}Hand`)]
      j.follow(j.fingers[s])
      const back = Math.max(over(hand.at, 0.05), ...j.fingers[s].map((f) => over(f.at, 0.025))), bent = over(elbow.at, 0.07)
      if (!back && !bent) continue
      const away = intoSeat({ x: 0, z: 0, facing: me.facing }, { x: 0, z: -1 })   // from the table, in the body's frame
      goal.copy(hand.at).addScaledVector(way.set(away.x, 0, away.z), back)
      const pole = level.subVectors(elbow.at, arm.at).addScaledVector(way, bent * 2).normalize()
      j.bend(arm, elbow, hand, goal, { pole })
    }
  }
  /** Whether the table is near enough to touch. */
  private near({ seat, x, z }: Sitter): boolean {
    const p = intoSeat(seat!, { x, z })
    return edgeOf(seat!.table!, p.x) - p.z < 0.75
  }

  private fit(seat: Seat, at: number, dt: number): void {
    const j = this.joints, chair = CHAIRS[seat.part], hips = j.of('Hips')
    const table = handsOn(chair, seat.table) ? seat.table : null
    j.read()
    const down = at >= 2 ? 1 : clamp((this.body.hipsHeight - hips.at.y) / (this.body.hipsHeight - this.lowest()), 0, 1)
    const lift = (chair.top - SINK - this.body.seat) * down
    const back = table ? 0 : smoothstep(at, 1.9, 2.7)
    const clip = SIDES.map((s): Limbs => ({ hand: j.of(`${s}Hand`).at.clone(), foot: j.of(`${s}Foot`).at.clone(), hip: j.of(`${s}UpLeg`).at.clone(), knee: j.of(`${s}Leg`).at.clone() }))
    hips.bone.position.y += lift / j.unit
    // with short legs, or one over the other, they sit further forward: calves are before a sofa, not in it
    if (chair.front !== undefined) hips.bone.position.z += (down * clamp(this.closed(chair, at) - Math.min(clip[0].knee.z, clip[1].knee.z) - 0.04, 0, 0.1)) / j.unit
    const [tableLean, seatLean] = LEANS[this.playing?.name ?? ''] ?? [0, 0]
    const wanted = table ? tableLean * smoothstep(at, 2.4, 2.9) : (chair.lean ?? 0) * seatLean * back
    this.leaning += (wanted - this.leaning) * (1 - Math.exp(-5 * dt))
    if (Math.abs(this.leaning) > 0.005) j.lean(this.leaning)
    else j.read()
    this.legs(seat, at, clip)
    this.arms(at, clip, lift, table, seat)
  }

  /** How far ahead ankles have to be not to be in a seat that is closed below, in the body's frame. */
  private closed(chair: ChairSpec, at: number): number {
    return chair.front === undefined ? -Infinity : chair.front - chair.hips - this.step * ahead01(at) + CALF
  }

  /** The hips' height once down on the seat, in the moves. */
  private low = 0
  private lowest(): number {
    if (!this.low) {
      const track = this.clips.get(SIT_DOWN.clip)?.tracks.find((t) => t.name === 'Hips.position')
      this.low = track ? track.values[track.values.length - 2] * this.joints.unit : 0.57
    }
    return this.low
  }

  /** Feet on the floor, or on the rail of a stool; under a table side by side, and never inside a sofa. */
  private legs(seat: Seat, at: number, clip: Limbs[]): void {
    const j = this.joints, chair = CHAIRS[seat.part]
    const planted = seat.table ? smoothstep(at, 2, 2.4) : 0
    const railed = chair.rail ? smoothstep(at, 1.5, 2) : 0
    const steady = Math.max(planted, railed)
    const closed = this.closed(chair, at)
    SIDES.forEach((s, i) => {
      const out = i === 0 ? 1 : -1
      const [hip, knee, foot] = [j.of(`${s}UpLeg`), j.of(`${s}Leg`), j.of(`${s}Foot`)]
      goal.copy(clip[i].foot)
      goal.y = Math.max(goal.y, j.onFloor(s))
      if (planted && !chair.rail) goal.lerp(rest.set(out * 0.12, j.ankle, 0.43 + (i ? 0.03 : 0)), planted)
      if (railed) goal.lerp(rest.set(out * 0.1, chair.rail!.y + j.ankle, chair.rail!.z - 0.05), railed)
      if (chair.moves === 'rolls' && at > 2 && at < 3) goal.y += 0.03 * Math.sin(Math.PI * (at - 2))
      goal.z = Math.max(goal.z, closed)
      if (steady) j.set(foot, turn.copy(foot.turn).slerp(j.feet[s], steady))
      way.set(out * 0.16, 0.5, 1).normalize()
      const pole = steady ? level.subVectors(knee.at, hip.at).normalize().lerp(way, steady) : undefined
      j.bend(hip, knee, foot, goal, { pole })
      // knees too high for this table: the feet further out
      const table = planted === 1 && !chair.rail && handsOn(chair, seat.table) ? seat.table : null
      for (let n = 0; table && n < 4; n += 1) {
        const edge = clamp((table.edge - chair.hips - hip.at.z) / (knee.at.z - hip.at.z), 0, 1)
        if (Math.max(knee.at.y, lerp(hip.at.y, knee.at.y, edge)) + THIGH <= table.under) break
        goal.z += 0.04
        j.bend(hip, knee, foot, goal, { pole })
      }
    })
  }

  /** Hands on the legs, on the table, over it, or on the keys; not in the seat, nor in the belly. */
  private arms(at: number, clip: Limbs[], lift: number, table: SeatTable | null, seat: Seat): void {
    const j = this.joints, chair = CHAIRS[seat.part]
    // off the legs and up before the table comes, then down on it
    const up = table ? smoothstep(at, 2.05, 2.35) : 0, on = table ? smoothstep(at, 2.4, 2.85) : 0
    const typing = this.playing?.name === 'type' ? this.playing.action.getEffectiveWeight() : 0
    const c = chairAt(seat.way, at)
    const here = { x: Math.sin(c.turn) * chair.hips, z: c.z + Math.cos(c.turn) * chair.hips, facing: c.turn }
    const surface = (x: number, z: number) => (table ? topAt(table, outOfSeat(here, { x, z })) : -Infinity)
    const manner = MANNERS[this.manner(seat)]
    SIDES.forEach((s, i) => {
      const out = i === 0 ? 1 : -1, was = clip[i]
      const [arm, elbow, hand] = [j.of(`${s}Arm`), j.of(`${s}ForeArm`), j.of(`${s}Hand`)]
      goal.copy(hand.at)
      // a hand that lay on a leg in the move still does, wherever the leg is now
      const leg = nearer(was.hand, clip)
      const along = clamp(free.subVectors(was.hand, clip[leg].hip).dot(way.subVectors(clip[leg].knee, clip[leg].hip)) / way.lengthSq(), 0, 1)
      const lies = 1 - smoothstep(rest.copy(clip[leg].hip).addScaledVector(way, along).distanceTo(was.hand), 0.14, 0.24)
      if (lies) {
        const [hip, knee] = [j.of(`${SIDES[leg]}UpLeg`).at, j.of(`${SIDES[leg]}Leg`).at]
        // leaning back they lie nearer to the hips
        free.lerpVectors(hip, knee, Math.max(0, along - 0.8 * Math.max(0, this.leaning))).add(was.hand).sub(rest)
        goal.lerp(free, lies)
      }
      // elbows point out and back, not to where they were for a hand further off
      const outwards = (much: number) => level.subVectors(elbow.at, arm.at).normalize().lerp(table ? way.set(out * 0.55, -0.35, -0.75) : way.set(out * 0.8, -0.45, -0.35), much)
      if (!table || !up) {
        // elbows stay in: beside the closed end of a sofa, and on the way up or down, for a neighbour's sake
        const room = Math.min(chair.ends ? chair.ends.x - out * seat.across : Infinity, at < 2.3 ? lerp(0.38, 0.6, smoothstep(at, 1.9, 2.3)) : Infinity)
        const inside = (p: THREE.Vector3, thick: number) => out * p.x <= room - thick || p.y - thick >= (at < 2.3 ? Infinity : chair.ends!.top)
        if (!inside(goal, 0.05)) goal.x = out * (room - 0.05)
        // nor do they go into the seat beside a leg
        const rim = (chair.front ?? 0.25) - chair.hips
        if (at >= 2) goal.y += j.over(s, goal, (px, pz) => (Math.abs(px) < 0.3 ? chair.top - 0.1 * smoothstep(pz, rim - 0.06, rim) : -Infinity))
        const belly = j.before(s, goal, this.body.trunk)
        goal.z += belly
        if (lies || room < 0.5 || belly) j.bend(arm, elbow, hand, goal, { pole: outwards(Math.max(lies, smoothstep(belly, 0, 0.05))), clear: (e) => inside(e, 0.06), swing: -out as 1 | -1 })
        return
      }

      // where the move has it in the air, it may be, over the table; else it lies on it
      const raised = smoothstep(was.hand.y, 0.62, 0.74)
      free.copy(hand.at)
      const edge = table.edge - here.z
      free.y = Math.max(free.y, lerp(table.top - 0.25, table.top + 0.05, smoothstep(free.z, edge - 0.24, edge - 0.1)))
      const m = manner[i], x = out * m.x
      const p = intoSeat(here, { x, z: edgeOf(table, x) + m.z })
      rest.set(p.x, table.top + (m.over ?? 0), p.z).lerp(free, raised)
      if (table.keys && typing) {
        const keys = intoSeat(here, table.keys), off = out * (hand.at.x - KEYS.left)
        // small people's hands would be on top of each other
        way.set(keys.x + out * Math.max(off, lerp(KEYS.apart, off, 0.3)), hand.at.y - lift - this.body.keys + table.top + KEYS.top, hand.at.z + keys.z - KEYS.ahead)
        rest.lerp(way, typing)
      }
      goal.lerp(way.set(out * 0.17, table.top + 0.09, 0.3), up).lerp(rest, on)

      const flat = up * (1 - raised * on) * (1 - typing)
      if (flat) {
        way.set(-out * Math.sin(m.turn), -0.05, Math.cos(m.turn)).applyAxisAngle(UP, -c.turn * on)
        j.set(hand, turn.copy(hand.turn).slerp(j.hand(s, way, UP, laid), flat))
        j.open(s, 0.88 * flat)
      }
      goal.y += j.over(s, goal, surface) * up
      j.bend(arm, elbow, hand, goal, {
        pole: outwards(Math.max(flat, lies * (1 - on))),
        swing: out,
        clear: (e) => [0, 0.25, 0.5, 0.75].every((f) => lerp(e.y, goal.y, f) - FOREARM >= surface(lerp(e.x, goal.x, f), lerp(e.z, goal.z, f))),
      })
    })
  }

  /** People do not all put their hands on a table alike. */
  private manner(seat: Seat): number {
    let h = 7
    for (const c of seat.id + this.body.id) h = (h * 31 + c.charCodeAt(0)) >>> 0
    return h % MANNERS.length
  }
}

/** How much people lean back in the seated moves, over what the moves do: at a table (radians), and in an easy chair (a share of its lean). */
const LEANS: Record<string, [number, number]> = {
  sit_idle: [0, 1], sit_talk: [-0.2, 0.5], sit_clap: [0, 0.7], sit_laugh: [0, 0.4], sit_cheer: [0, 0.6], [SIT_WAVE]: [0, 0.6],
}
type Limbs = { hand: THREE.Vector3; foot: THREE.Vector3; hip: THREE.Vector3; knee: THREE.Vector3 }
const UP = new THREE.Vector3(0, 1, 0)
/** Metres: from the ankle's middle to the back of the calf; from the thigh's bone to its top; half a forearm in its sleeve. */
const CALF = 0.1, THIGH = 0.07, FOREARM = 0.042
/** The keyboard: how far in front of the hips and to their left the typing move has it, the keys' height over a desk, and how far from its middle a wrist is. */
const KEYS = { ahead: 0.575, left: 0.06, top: 0.026, apart: 0.12 }
/** What lies on a desk, against the middle of the keys (Desktops.tsx): to the sitter's left, forward, half its size, its height. */
const ON_DESK = [{ x: 0, z: 0, w: 0.22, d: 0.07, h: KEYS.top }, { x: -0.33, z: 0.01, w: 0.03, d: 0.05, h: 0.035 }]

/** Hands at rest on a table, the left one first: to the side, in from the edge, turned in by, lying on the other. */
type Hand = { x: number; z: number; turn: number; over?: number }
const MANNERS: [Hand, Hand][] = [
  [{ x: 0.17, z: 0.08, turn: 0.4 }, { x: 0.17, z: 0.08, turn: 0.4 }],
  [{ x: 0.12, z: 0.09, turn: 1.05, over: 0.03 }, { x: 0.1, z: 0.1, turn: 1.05 }],
  [{ x: 0.18, z: 0.12, turn: 0.35 }, { x: 0.13, z: 0.07, turn: 0.8 }],
  [{ x: 0.12, z: 0.07, turn: 0.85 }, { x: 0.18, z: 0.11, turn: 0.3 }],
]

/** How far forward of the chair's middle a table's edge is, `x` to the sitter's left. */
const edgeOf = (table: SeatTable, x: number): number => table.edge + (table.radius ? table.radius - Math.sqrt(Math.max(0, table.radius ** 2 - x * x)) : 0)
/** The height of a table there (in the seat's frame), or of what lies on it. */
function topAt(table: SeatTable, p: { x: number; z: number }): number {
  if (p.z < edgeOf(table, p.x)) return -Infinity
  let high = 0
  if (table.keys) for (const o of ON_DESK) {
    const off = Math.hypot(Math.max(0, Math.abs(p.x - table.keys.x - o.x) - o.w), Math.max(0, Math.abs(p.z - table.keys.z - o.z) - o.d))
    high = Math.max(high, o.h * (1 - smoothstep(off, 0, 0.02)))
  }
  return table.top + high
}
/** Which leg a hand is nearer to. */
function nearer(hand: THREE.Vector3, legs: Limbs[]): number {
  const [a, b] = legs.map((l) => Math.abs(hand.x - (l.hip.x + l.knee.x) / 2))
  return a <= b ? 0 : 1
}
