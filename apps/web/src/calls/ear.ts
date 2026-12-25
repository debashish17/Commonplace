/**
 * Cuts one microphone into utterances and plays each to a listener of its own, from its first
 * sound, however long that listener took to start. Several outputs, so the next utterance has a
 * listener while the last ones are still being written down. Pure: ear.worklet.ts runs it on the
 * audio thread, where a tab in the background hears as well as one in front.
 *
 * The numbers are what Chrome's recogniser does best with, measured on spoken meetings
 * (docs/rethink/eval/README.md): it wants some quiet first, loses what follows a pause, and
 * misses a word that stands alone ("Right.").
 */
export const OUTPUTS = 3
/** `seconds` of talk in an utterance, and the pieces it was put together from. */
export type Played = { seconds: number; parts: number }
export type EarEvent = { type: 'begun'; id: number } | ({ type: 'played'; id: number } & Played)

/** Sound kept, so an utterance can be played late, or again. */
const KEEP_S = 60
/** Quiet played before each utterance. */
const LEAD_S = 1
/** Kept before the first sound and after the last: words begin and end softly. */
const BEFORE_S = 0.2
const AFTER_S = 0.15
/** A pause this long ends an utterance. */
const PAUSE_S = 0.25
/** Unless so little was said yet: then what follows within WAIT_S belongs to it, and the pause is played as short as GAP_S. */
const SHORT_S = 1.6
const WAIT_S = 0.9
const GAP_S = 0.16
/** Somebody who never pauses is cut here. */
const LONGEST_S = 20

const dB = (power: number) => 10 * Math.log10(power + 1e-10)
const between = (low: number, x: number, high: number) => Math.min(high, Math.max(low, x))

/** Stretches of the microphone, by sample; the last is open (`to` null) while somebody talks. */
type Utterance = { id: number; parts: { from: number; to: number | null }[]; talk: number; done: boolean }
type Playing = { id: number; part: number; last: number | null; at: number; lead: number }

export class Ear {
  private readonly ring: Float32Array
  private written = 0
  private readonly said = new Map<number, Utterance>()
  private readonly playing: (Playing | null)[] = Array.from({ length: OUTPUTS }, () => null)
  private now: Utterance | null = null
  private next = 1
  /** Up to here the sound belongs to an utterance already. */
  private taken = 0
  private noise = -60
  private loud = 0
  private firstLoud = 0
  private lastLoud = 0

  constructor(private readonly rate: number) {
    this.ring = new Float32Array(rate * KEEP_S)
  }

  private s(seconds: number): number {
    return Math.round(seconds * this.rate)
  }

  /** The next piece of the microphone, a few milliseconds. Says when an utterance begins. */
  hear(block: Float32Array): EarEvent[] {
    let power = 0
    for (const x of block) {
      this.ring[this.written % this.ring.length] = x
      this.written += 1
      power += x * x
    }
    const level = dB(power / block.length)
    // The room's own noise: falls to a quiet moment at once, and creeps up when the room gets louder.
    this.noise = level < this.noise ? this.noise + (level - this.noise) * 0.3 : this.noise + 1.5 * (block.length / this.rate)
    const isLoud = level > between(-55, this.noise + 9, -32)
    this.loud = isLoud ? Math.min(6, this.loud + 1) : Math.max(0, this.loud - 1)
    if (isLoud) this.lastLoud = this.written

    const quiet = this.written - this.lastLoud
    const part = this.now?.parts.at(-1)
    if (part?.to === null) {
      if (quiet > this.s(PAUSE_S)) this.pause()
      else if (this.written - part.from > this.s(LONGEST_S)) this.end(this.written)
    } else if (this.loud >= 4) {
      return this.begin()
    } else if (quiet > this.s(WAIT_S)) {
      this.end(this.lastLoud + this.s(AFTER_S))
    }
    return []
  }

  private begin(): EarEvent[] {
    const more = this.now
    const from = Math.max(this.taken, this.written - this.s(more ? GAP_S / 2 : BEFORE_S))
    this.firstLoud = this.written
    if (more) {
      more.parts.push({ from, to: null })
      return []
    }
    this.now = { id: this.next, parts: [{ from, to: null }], talk: 0, done: false }
    this.next += 1
    this.said.set(this.now.id, this.now)
    return [{ type: 'begun', id: this.now.id }]
  }

  /** Nobody talks for a moment: the utterance is over, or waits for more when it is a short one. */
  private pause(): void {
    const u = this.now!
    if (u.talk + this.lastLoud - this.firstLoud > this.s(SHORT_S)) this.end(this.lastLoud + this.s(AFTER_S))
    else this.close(u, this.lastLoud + this.s(GAP_S / 2))
  }

  /** The open part, if there is one, ends here. */
  private close(u: Utterance, to: number): void {
    const part = u.parts.at(-1)!
    if (part.to === null) u.talk += Math.max(0, this.lastLoud - this.firstLoud)
    part.to = this.taken = to
    this.loud = 0
  }

  private end(to: number): void {
    if (!this.now) return
    this.close(this.now, to)
    this.now.done = true
    this.now = null
  }

  /** Muted, or leaving: what is being said ends here. */
  finish(): void {
    this.end(this.written)
  }

  /** Its listener is ready: play this utterance from the start, or one part of it. It may be played again. */
  play(output: number, id: number, part?: number): void {
    const from = this.said.get(id)?.parts[part ?? 0]?.from
    if (from === undefined) return
    this.playing[output] = { id, part: part ?? 0, last: part ?? null, at: Math.max(from, this.written - this.ring.length), lead: this.s(LEAD_S) }
  }

  /** It was written down, or given up. */
  forget(id: number): void {
    this.said.delete(id)
  }

  /** The next piece for a listener; silence when there is nothing to say. Says when an utterance was played to its end. */
  fill(output: number, block: Float32Array): EarEvent | null {
    block.fill(0)
    const p = this.playing[output]
    const u = p && this.said.get(p.id)
    if (!p || !u) return null
    if (p.lead > 0) {
      p.lead -= block.length
      return null
    }
    const isLast = () => (p.last === null ? u.done && p.part === u.parts.length - 1 : p.part === p.last)
    for (let i = 0; i < block.length; i += 1) {
      const { to } = u.parts[p.part]
      if (p.at < (to ?? this.written)) {
        block[i] = this.ring[p.at % this.ring.length]
        p.at += 1
      } else if (to !== null && !isLast() && u.parts[p.part + 1]) {
        p.part += 1
        p.at = u.parts[p.part].from
        i -= 1
      } else {
        break // it goes on, or that was all
      }
    }
    const { to } = u.parts[p.part]
    if (to === null || p.at < to || !isLast()) return null
    this.playing[output] = null
    return { type: 'played', id: p.id, seconds: u.talk / this.rate, parts: u.parts.length }
  }
}
