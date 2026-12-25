import { describe, expect, it } from 'vitest'
import { Ear, OUTPUTS, type EarEvent } from './ear'

const RATE = 16_000
const BLOCK = 128

/** A microphone: pieces of [seconds, loudness], with the sample's own number hidden in the sound. */
function mic(...pieces: [seconds: number, loudness: number][]): Float32Array {
  const out: number[] = []
  for (const [seconds, loudness] of pieces) for (let i = 0; i < seconds * RATE; i += 1) out.push((i % 2 ? 1 : -1) * loudness)
  return Float32Array.from(out)
}
const HUSH = 0.0005
const VOICE = 0.1

/** Runs the ear over a microphone; each utterance's listener is ready `late` seconds after it begins. */
function listen(sound: Float32Array, late = 0.1) {
  const ear = new Ear(RATE)
  const begun: { id: number; at: number }[] = []
  const heard = new Map<number, number[]>()
  const played: { id: number; at: number; seconds: number; parts: number }[] = []
  const busy: (number | null)[] = Array.from({ length: OUTPUTS }, () => null)
  const due: { id: number; at: number }[] = []
  for (let n = 0; n + BLOCK <= sound.length; n += BLOCK) {
    const t = n / RATE
    for (const e of ear.hear(sound.subarray(n, n + BLOCK))) { begun.push({ id: e.id, at: t }); due.push({ id: e.id, at: t + late }) }
    while (due.length && due[0].at <= t && busy.includes(null)) { const { id } = due.shift()!; const free = busy.indexOf(null); busy[free] = id; ear.play(free, id); heard.set(id, []) }
    busy.forEach((id, i) => {
      const block = new Float32Array(BLOCK)
      const event: EarEvent | null = ear.fill(i, block)
      if (id !== null) heard.get(id)!.push(...block)
      if (event?.type === 'played') { played.push({ ...event, at: t }); busy[i] = null }
    })
  }
  const loudSeconds = (id: number) => heard.get(id)!.filter((x) => Math.abs(x) > 0.01).length / RATE
  return { ear, begun, played, heard, loudSeconds }
}

describe('cutting a microphone into utterances', () => {
  it('hears two sentences apart, whole, though their listeners were not ready', () => {
    const { begun, played, loudSeconds } = listen(mic([1, HUSH], [2, VOICE], [1, HUSH], [1.5, VOICE], [2, HUSH]), 0.4)
    expect(begun.map((b) => Math.round(b.at * 10) / 10)).toEqual([1, 4])
    expect([loudSeconds(1), loudSeconds(2)]).toEqual([2, 1.5]) // not a sample lost
    expect(played.map((p) => p.id)).toEqual([1, 2])
    expect(played[0].at).toBeLessThan(4.8) // said by 3 s; a second of quiet, 0.4 s of waiting and the edges come on top
  })

  it('plays a word that stands alone together with what follows, without the pause between them', () => {
    const { begun, played, heard, loudSeconds } = listen(mic([1, HUSH], [0.4, VOICE], [0.7, HUSH], [2, VOICE], [0.6, HUSH], [1, VOICE], [3, HUSH]))
    expect(begun).toHaveLength(2) // "Right." and its sentence, then the next sentence
    expect([loudSeconds(1), loudSeconds(2)]).toEqual([2.4, 1])
    const sounds = heard.get(1)!.map((x) => Math.abs(x) > 0.01)
    const [end, again] = [sounds.indexOf(false, sounds.indexOf(true)), 0].map((x, i, a) => (i ? sounds.indexOf(true, a[0]) : x))
    expect((again - end) / RATE).toBeCloseTo(0.16, 1)
    expect(played.map((p) => [p.id, Math.round(p.seconds), p.parts])).toEqual([[1, 2, 2], [2, 1, 1]])
    // nothing follows: it is played by itself, soon
    const alone = listen(mic([1, HUSH], [0.4, VOICE], [3, HUSH]))
    expect([alone.begun.length, alone.loudSeconds(1)]).toEqual([1, 0.4])
    expect(alone.played[0].at).toBeLessThan(3)
  })

  it('keeps a short pause inside a sentence, and lets a new one overlap the last', () => {
    expect(listen(mic([1, HUSH], [2, VOICE], [0.2, HUSH], [1, VOICE], [2, HUSH])).begun).toHaveLength(1)
    // the second begins 0.4 s after the first ends, while the first's late listener is still at work
    const { begun, loudSeconds } = listen(mic([1, HUSH], [3, VOICE], [0.4, HUSH], [2, VOICE], [3, HUSH]), 1.2)
    expect(begun).toHaveLength(2)
    expect([loudSeconds(1), loudSeconds(2)]).toEqual([3, 2])
  })

  it('takes the soft beginning of a word along', () => {
    const { heard } = listen(mic([1, HUSH], [0.2, 0.0012], [1, VOICE], [2, HUSH]))
    expect(heard.get(1)!.filter((x) => Math.abs(Math.abs(x) - 0.0012) < 1e-6).length / RATE).toBeCloseTo(0.2, 1)
  })

  it('is not fooled by silence, one click, or a noisy room', () => {
    expect(listen(mic([5, 0])).begun).toHaveLength(0)
    expect(listen(mic([2, HUSH], [0.01, 0.5], [2, HUSH])).begun).toHaveLength(0)
    // a fan comes on: taken for speech at first, and then for the room
    const fan = listen(mic([2, HUSH], [40, 0.004], [1.5, VOICE], [5, 0.004]))
    expect(fan.begun.at(-1)!.at).toBeCloseTo(42, 0)
    expect(fan.loudSeconds(fan.begun.at(-1)!.id)).toBe(1.5)
  })

  it('can play the parts of an utterance one at a time', () => {
    const { ear } = listen(mic([1, HUSH], [0.4, VOICE], [0.7, HUSH], [2, VOICE], [3, HUSH]))
    const part = (n: number) => { let loud = 0; ear.play(0, 1, n); for (;;) { const b = new Float32Array(BLOCK); const e = ear.fill(0, b); loud += b.filter((x) => Math.abs(x) > 0.01).length; if (e) return loud / RATE } }
    expect([part(0), part(1)]).toEqual([0.4, 2])
  })

  it('cuts somebody who never stops, without losing a word', () => {
    const { begun, loudSeconds } = listen(mic([1, HUSH], [50, VOICE], [3, HUSH]))
    expect(begun).toHaveLength(3)
    expect(begun.reduce((s, b) => s + loudSeconds(b.id), 0)).toBeCloseTo(50, 1)
  })

  it('ends at once when the microphone is muted, and can play an utterance again', () => {
    const ear = new Ear(RATE)
    const sound = mic([1, HUSH], [1, VOICE])
    for (let n = 0; n + BLOCK <= sound.length; n += BLOCK) ear.hear(sound.subarray(n, n + BLOCK))
    ear.finish()
    const all = (part?: number) => { const out: number[] = []; ear.play(0, 1, part); for (let i = 0; i < 1000; i += 1) { const b = new Float32Array(BLOCK); const e = ear.fill(0, b); out.push(...b); if (e) return out } throw new Error('never ended') }
    const first = all()
    expect(first.filter((x) => Math.abs(x) > 0.01).length / RATE).toBeCloseTo(1, 1)
    expect(all()).toEqual(first)
    expect(all(0)).toEqual(first) // its only part
    ear.forget(1)
    ear.play(0, 1)
    expect(ear.fill(0, new Float32Array(BLOCK))).toBeNull()
  })
})
