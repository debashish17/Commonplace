import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { LINE_MAX, SERVER_MESSAGE, isScripted, type Said as Heard } from '@office/shared'
import { changed } from '../access/data'
import { useApp } from '../app/store'
import { messageListeners, myCall, notify, send, useNet } from '../net/room'
import { turns, type HeardLine } from './captions'
import { useMedia } from './media'
import { chromeSpeech, type Said, type SpeechSource } from './speech'

/**
 * Captions for business calls (M5). While your call is business and your microphone is live,
 * your own speech is captioned and each final line goes to the office room, which keeps it for
 * the meeting notes and shows it to the call. Personal calls are never captioned.
 */
type Captions = { lines: HeardLine[]; interim: string; problem: string | null }
const LINES_KEPT = 1000
export const useCaptions = create<Captions>(() => ({ lines: [], interim: '', problem: null }))

let source: SpeechSource = chromeSpeech()
/** Swap the speech source (another engine, or a scripted one for tests). */
export const setSpeechSource = (next: SpeechSource) => { source = next }

const PROBLEM: Record<string, string> = {
  unsupported: 'Captions need Chrome; this call is still business, but nothing you say is captioned.',
  'not-allowed': 'Captions are blocked: allow the microphone for speech recognition.',
  'no-audio-track': 'Captions start when your microphone is on.',
}

/** A scripted colleague has no voice to go by: while their line is read, they are the one speaking. */
let reading: ReturnType<typeof setTimeout> | undefined
function speaks(id: string, text: string) {
  clearTimeout(reading)
  useMedia.setState({ speaking: [id] })
  reading = setTimeout(() => useMedia.setState((s) => ({ speaking: s.speaking.filter((other) => other !== id) })), 1000 + 45 * text.length)
}

messageListeners.add((type, message) => {
  if (type === SERVER_MESSAGE.caption) {
    const m = message as Heard
    useCaptions.setState((s) => ({ lines: [...s.lines, { ...m, at: Date.now() }].slice(-LINES_KEPT) }))
    if (isScripted(m.from)) speaks(m.from, m.text)
  } else if (type === SERVER_MESSAGE.brainChanged) {
    changed()
  } else if (type === SERVER_MESSAGE.meetingSaved) {
    const m = message as { topics: number; unplaced: number; proposals: number }
    notify(`Meeting notes saved: ${m.topics} topic${m.topics === 1 ? '' : 's'}, ${m.proposals} proposed change${m.proposals === 1 ? '' : 's'}${m.unplaced ? `, ${m.unplaced} to place` : ''}.`, 15,
      m.proposals ? { label: 'Open approvals', go: () => useApp.getState().setSection('approvals') } : { label: 'Open meetings', go: () => useApp.getState().setSection('meetings') })
    changed()
  }
})

/**
 * Send one final line of your own speech (also used by the dev "say" hook). What was said just
 * before leaving `callId` still goes to it: the server takes last words for a moment.
 */
export function sendLine(text: string, callId = myCall(useNet.getState())?.id, said?: Said): void {
  const call = myCall(useNet.getState())
  if (!callId || !text.trim() || (call?.id === callId && call.privacy !== 'business')) return
  send.transcriptLine({ callId, text: text.trim().slice(0, LINE_MAX), ...(said && { agoMs: Math.min(120_000, Date.now() - said.began), lastedMs: said.lastedMs }) })
}

export default function Transcriber() {
  const call = useNet((s) => myCall(s))
  const business = call?.privacy === 'business'
  const callId = call?.id ?? null
  const live = useMedia((s) => s.state === 'live')
  const heard = useNet((s) => s.token?.callId === callId && !s.token?.quiet)
  const track = useMedia((s) => (s.micOn ? s.mic : null))
  useEffect(() => {
    useCaptions.setState({ lines: [], interim: '', problem: null })
  }, [callId])
  useEffect(() => {
    // Said to everyone as they enter such a call, and when a call becomes one.
    if (business && heard) notify('This is a business call. Chrome sends what is said to an online service that turns it into text, and the team gets notes from it.', 12)
  }, [business, heard, callId])
  useEffect(() => {
    if (!business || !live || !callId) return
    if (!track) {
      useCaptions.setState({ problem: PROBLEM['no-audio-track'] })
      return
    }
    useCaptions.setState({ problem: null })
    source.start(track, (text, final) => {
      useCaptions.setState({ interim: final ? '' : text, problem: null })
      if (final) sendLine(text, callId, final)
    }, (code) => useCaptions.setState({ problem: PROBLEM[code] ?? 'Captions are not coming through. Your call continues.' }))
    return () => {
      source.stop()
      useCaptions.setState({ interim: '' })
    }
  }, [business, live, track, callId])
  useEffect(() => {
    // Development and e2e: say a line as if it was captioned, so tests need no voices and no network.
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__officeSay = (text: string) => sendLine(text)
  }, [])
  return null
}

/** Say something without a microphone: it is a line of the call like any other. */
export function SayLine() {
  const [text, setText] = useState('')
  return (
    <form className="say" onSubmit={(e) => { e.preventDefault(); sendLine(text); setText('') }}>
      <input aria-label="Say something" placeholder="Type to say something…" maxLength={LINE_MAX} value={text} onChange={(e) => setText(e.target.value)} />
      <button type="submit" disabled={!text.trim()}>Say</button>
    </form>
  )
}

/** The last things said in your business call, the newest always in view, and why captions are off when they are. */
export function CaptionStrip() {
  const lines = useCaptions((s) => s.lines)
  const interim = useCaptions((s) => s.interim)
  const problem = useCaptions((s) => s.problem)
  return (
    <div className="captions" aria-label="Captions" aria-live="polite">
      {turns(lines.slice(-8)).slice(-3).map((l, i) => <div key={i}><b>{l.speaker}:</b> {l.text}</div>)}
      {interim && <div className="mut">{interim}…</div>}
      {problem && <div className="mut">{problem}</div>}
      {!lines.length && !interim && !problem && <div className="mut">Listening. Notes and proposals come after the call ends.</div>}
    </div>
  )
}
