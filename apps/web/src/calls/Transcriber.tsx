import { useEffect } from 'react'
import { create } from 'zustand'
import { SERVER_MESSAGE } from '@office/shared'
import { changed } from '../access/data'
import { messageListeners, myCall, notify, send, useNet } from '../net/room'
import { useMedia } from './media'
import { chromeSpeech, type SpeechSource } from './speech'

/**
 * Captions for business calls (M5). While your call is business and your microphone is live,
 * your own speech is captioned and each final line goes to the office room, which keeps it for
 * the meeting notes and shows it to the call. Personal calls are never captioned.
 */
export type Caption = { callId: string; speaker: string; text: string }
type Captions = { lines: Caption[]; interim: string; problem: string | null }
export const useCaptions = create<Captions>(() => ({ lines: [], interim: '', problem: null }))

let source: SpeechSource = chromeSpeech()
/** Swap the speech source (another engine, or a scripted one for tests). */
export const setSpeechSource = (next: SpeechSource) => { source = next }

const PROBLEM: Record<string, string> = {
  unsupported: 'Captions need Chrome; this call is still business, but nothing you say is captioned.',
  'not-allowed': 'Captions are blocked: allow the microphone for speech recognition.',
  'no-audio-track': 'Captions start when your microphone is on.',
}

messageListeners.add((type, message) => {
  if (type === SERVER_MESSAGE.caption) {
    const m = message as Caption
    useCaptions.setState((s) => ({ lines: [...s.lines, m].slice(-8) }))
  } else if (type === SERVER_MESSAGE.brainChanged) {
    changed()
  } else if (type === SERVER_MESSAGE.meetingSaved) {
    const m = message as { topics: number; unplaced: number; proposals: number }
    notify(`Meeting notes saved: ${m.topics} topic${m.topics === 1 ? '' : 's'}, ${m.proposals} proposed change${m.proposals === 1 ? '' : 's'}${m.unplaced ? `, ${m.unplaced} to place` : ''}. See Meetings.`)
    changed()
  }
})

/** Send one final line of your own speech (also used by the dev "say" hook). */
export function sendLine(text: string): void {
  const call = myCall(useNet.getState())
  if (call?.privacy === 'business' && text.trim()) send.transcriptLine(call.id, text.trim().slice(0, 500))
}

export default function Transcriber() {
  const call = useNet((s) => myCall(s))
  const business = call?.privacy === 'business'
  const callId = call?.id ?? null
  const live = useMedia((s) => s.state === 'live')
  const track = useMedia((s) => (s.micOn ? s.mic : null))
  useEffect(() => {
    useCaptions.setState({ lines: [], interim: '', problem: null })
  }, [callId])
  useEffect(() => {
    // Said to everyone as they enter such a call, and when a call becomes one.
    if (business) notify('This is a business call: what is said is transcribed, and becomes notes for the people in it and the client’s team.', 12)
  }, [business, callId])
  useEffect(() => {
    if (!business || !live) return
    if (!track) {
      useCaptions.setState({ problem: PROBLEM['no-audio-track'] })
      return
    }
    useCaptions.setState({ problem: null })
    source.start(track, (text, final) => {
      if (final) {
        useCaptions.setState({ interim: '' })
        sendLine(text)
      } else {
        useCaptions.setState({ interim: text })
      }
    }, (code) => useCaptions.setState({ problem: PROBLEM[code] ?? 'Captions stopped. Your call continues.' }))
    return () => source.stop()
  }, [business, live, track, callId])
  useEffect(() => {
    // Development and e2e: say a line as if it was captioned (headless Chrome has no speech engine).
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__officeSay = sendLine
  }, [])
  return null
}

/** The last lines said in your business call, and why captions are off when they are. */
export function CaptionStrip() {
  const lines = useCaptions((s) => s.lines)
  const interim = useCaptions((s) => s.interim)
  const problem = useCaptions((s) => s.problem)
  return (
    <div className="captions" aria-label="Captions" aria-live="polite">
      {lines.slice(-3).map((l, i) => <div key={i}><b>{l.speaker}:</b> {l.text}</div>)}
      {interim && <div className="mut">{interim}…</div>}
      {problem && <div className="mut">{problem}</div>}
      {!lines.length && !interim && !problem && <div className="mut">Listening. Notes and proposals come after the call ends.</div>}
    </div>
  )
}
