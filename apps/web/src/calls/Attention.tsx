import { useEffect, useRef } from 'react'
import { useNet } from '../net/room'

/**
 * Calls you can hear, and a tab that says what waits: a ring only shown in one corner of one
 * window is a missed call for anyone looking at another. Two soft tones, made here, so there is
 * no sound file; silent until the page has been clicked once, as browsers require.
 */
let audio: AudioContext | null = null

function tone(pitch: number, at: number, seconds: number): void {
  const ctx = audio!
  const start = ctx.currentTime + at
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(0, start)
  gain.gain.linearRampToValueAtTime(0.12, start + 0.02)
  gain.gain.exponentialRampToValueAtTime(0.001, start + seconds)
  gain.connect(ctx.destination)
  const osc = ctx.createOscillator()
  osc.frequency.value = pitch
  osc.connect(gain)
  osc.start(start)
  osc.stop(start + seconds)
}

function play(notes: [pitch: number, at: number][]): void {
  try {
    audio ??= new AudioContext()
    if (audio.state === 'suspended') void audio.resume()
    for (const [pitch, at] of notes) tone(pitch, at, 0.35)
  } catch {
    // No sound on this machine: the ring still shows.
  }
}
const ring = () => play([[659, 0], [523, 0.25], [659, 0.8], [523, 1.05]])
const knock = () => play([[196, 0], [196, 0.18]])

export default function Attention() {
  const caller = useNet((s) => s.rings[0]?.fromName ?? null)
  const knocks = useNet((s) => s.knocks.length)
  const waiting = useNet((s) => s.requests.length + Object.values(s.unread).reduce((a, b) => a + b, 0))
  useEffect(() => {
    if (!caller) return
    ring()
    const again = setInterval(ring, 3000)
    return () => clearInterval(again)
  }, [caller])
  const before = useRef(0)
  useEffect(() => {
    if (knocks > before.current) knock()
    before.current = knocks
  }, [knocks])
  useEffect(() => {
    document.title = caller ? `${caller} is calling` : knocks ? 'Someone is knocking' : waiting ? `(${waiting}) Commonplace` : 'Commonplace'
  }, [caller, knocks, waiting])
  return null
}
