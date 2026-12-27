import type { EarEvent, Played } from './ear'
import { openEar, type EarHandle } from './openEar'

/**
 * Speech to text behind a switchable interface (M5, Q39). Each person captions their own speech:
 * the source listens to *their published microphone track* only, and reports what it hears as
 * running text and then a final line. Chrome's built-in recognition is the one source today;
 * another (a hosted model) can replace it by implementing SpeechSource. Speech text is never
 * logged and no audio is stored.
 */
export interface SpeechSource {
  readonly name: string
  /** False when this browser cannot caption a given track; calls still work. */
  readonly supported: boolean
  start(track: MediaStreamTrack, onLine: OnLine, onError: (code: string) => void): void
  stop(): void
}
/** Running text, then the final line with when it was said: text comes seconds after the words. */
export type OnLine = (text: string, final: Said | null) => void
export type Said = { began: number; lastedMs: number }

type Result = { isFinal: boolean; 0: { transcript: string } }
type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  onaudiostart: (() => void) | null
  onresult: ((e: { results: ArrayLike<Result> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  /** Chrome: listen to this exact track. Never started without one (no default microphone). */
  start(track: MediaStreamTrack): void
  stop(): void
  abort(): void
}
type RecognitionCtor = new () => Recognition

function ctor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

/** Only Chrome binds recognition to a given track; other browsers are not trusted with it. */
const isChrome = () => typeof navigator !== 'undefined' && /\b(?:Chrome|HeadlessChrome)\/\d+/.test(navigator.userAgent) && !/\b(?:Edg|OPR|Brave)\//.test(navigator.userAgent)

/** Whether what you say in a business call can be written down in this browser (Chrome only). */
export const canTranscribe = (): boolean => isChrome() && ctor() !== null

/** The English this browser is set to ("en-IN", "en-GB"): Chrome listens for the accent it is told. */
export const spokenEnglish = (languages: readonly string[] = typeof navigator === 'undefined' ? [] : navigator.languages) =>
  languages.find((l) => /^en-[a-z]{2}$/i.test(l)) ?? 'en-US'

const words = (text: string) => text.split(/\s+/).filter(Boolean)

/** Chrome now and then drops the end of what it had already heard ("by January 18", then "by January"). */
export function withTail(final: string, heard: string): string {
  const [kept, before] = [words(final), words(heard)]
  if (kept.length < 2) return final
  const end = kept.slice(-2).join(' ').toLowerCase()
  for (let i = before.length; i >= 2; i -= 1) {
    if (before.slice(i - 2, i).join(' ').toLowerCase() === end) return [...kept, ...before.slice(i)].join(' ')
  }
  return final
}

/** Chrome now and then loses its place, and after a moment begins its text anew: what it had is lost unless kept. */
export function beganAnew(text: string, heard: string, silentMs: number): boolean {
  const before = new Set(words(heard.toLowerCase()))
  return silentMs > 700 && before.size > 1 && !words(text.toLowerCase()).some((w) => before.has(w))
}

/** Trying again is no use after these. */
const FATAL = new Set(['not-allowed', 'service-not-allowed', 'language-not-supported'])
const ATTEMPTS = 3
/** A recogniser that has not begun by then never will. */
const BEGIN_MS = 8000
/** One that has heard everything ends by itself, sooner; stopped earlier, it would drop the last words. */
const STOP_MS = 1500
const END_MS = 4000

/** What one recogniser made of what it was played; `played` is null when it did not hear it to the end. */
type Take = { text: string; error: string; played: Played | null }
/** People say two or three words a second. Where far fewer came out, Chrome lost some without a word about it. */
const isThin = ({ text, played }: Take) => !played || (played.seconds > 1 && words(text).length < 1.4 * played.seconds)

/**
 * Chrome hears one utterance well and loses the ones after it in the same session, without an
 * error. So the Ear cuts the microphone at its pauses, and each utterance has a recogniser of its
 * own, which hears it from the first sound. Returns how to stop: what was said still comes.
 */
function listenTo(Ctor: RecognitionCtor, lang: string, open: typeof openEar, mic: MediaStreamTrack, onLine: OnLine, onError: (code: string) => void): () => void {
  let on = true
  let ear: EarHandle | null = null
  const waiting: number[] = []
  const free: number[] = []
  const playedOut = new Map<number, (played: Played) => void>() // by utterance: tell its recogniser that was all
  const said: { id: number; began: number; line: { text: string; lastedMs: number } | null }[] = [] // in order; null until written down

  /** One recogniser hears an utterance, or one part of it. */
  const hear = (id: number, output: number, how: { part?: number; long?: boolean } = {}) => new Promise<Take>((done) => {
    let lost = '' // what Chrome had before it began anew
    let heard = '' // the fullest running text since
    let heardAt = 0
    let final = ''
    let error = ''
    let played: Played | null = null
    const r = new Ctor()
    let timer = setTimeout(() => r.abort(), BEGIN_MS)
    r.lang = lang
    r.continuous = Boolean(how.long)
    r.interimResults = true
    r.onaudiostart = () => {
      clearTimeout(timer)
      ear?.tell({ play: output, id, part: how.part })
    }
    r.onresult = (e) => {
      const parts = Array.from(e.results)
      const text = parts.map((p) => p[0].transcript).join('').trim()
      if (beganAnew(text, heard, Date.now() - heardAt)) [lost, heard] = [`${lost} ${heard}`.trim(), '']
      heardAt = Date.now()
      final = parts.every((p) => p.isFinal) ? text : ''
      if (words(text).length >= words(heard).length) heard = text
      if (text && said.at(-1)?.id === id) onLine(`${lost} ${text}`.trim(), null)
    }
    r.onerror = (e) => {
      if (e.error !== 'no-speech') error = e.error
    }
    r.onend = () => {
      clearTimeout(timer)
      playedOut.delete(id)
      done({ text: `${lost} ${final ? withTail(final, heard) : heard}`.trim(), error, played })
    }
    playedOut.set(id, (all) => {
      played = all
      timer = setTimeout(() => {
        timer = setTimeout(() => r.abort(), END_MS)
        r.stop()
      }, STOP_MS)
    })
    try {
      r.start(ear!.tracks[output])
    } catch {
      error = 'start-failed'
      r.onend()
    }
  })

  /** Heard again in another way: its parts apart, or all of it in a long session. The fuller text counts. */
  const again = async (id: number, output: number, first: Take): Promise<string> => {
    const parts = first.played?.parts ?? 1
    const texts: string[] = []
    if (parts === 1) texts.push((await hear(id, output, { long: true })).text)
    else for (let part = 0; part < parts; part += 1) texts.push((await hear(id, output, { part })).text)
    const second = texts.filter(Boolean).join(' ')
    return words(second).length > words(first.text).length ? second : first.text
  }

  const write = async (id: number, output: number) => {
    let take = await hear(id, output)
    for (let n = 1; take.error && !take.text && !FATAL.has(take.error) && n < ATTEMPTS; n += 1) {
      await new Promise((next) => setTimeout(next, 300 * n))
      take = await hear(id, output) // the Ear still has it
    }
    if (take.error && !take.text && on) onError(take.error)
    if (FATAL.has(take.error)) on = false
    // Not while others wait for a listener, or somebody is leaving.
    const text = on && !take.error && isThin(take) && !waiting.length && free.length ? await again(id, output, take) : take.text
    ear?.tell({ forget: id })
    settle(id, text, take.played)
    free.push(output)
    next()
  }

  const settle = (id: number, text: string, played: Played | null) => {
    const mine = said.find((u) => u.id === id)
    if (mine) mine.line = { text, lastedMs: Math.round(1000 * (played?.seconds ?? 0)) }
    while (said[0]?.line) {
      const { began, line } = said.shift()!
      if (line!.text) onLine(line!.text, { began, lastedMs: line!.lastedMs })
    }
    if (!on && !said.length) ear?.close()
  }

  const next = () => {
    while (waiting.length && free.length) void write(waiting.shift()!, free.shift()!)
  }

  const onEvent = (e: EarEvent) => {
    if (e.type === 'played') playedOut.get(e.id)?.(e)
    else if (on) {
      said.push({ id: e.id, began: Date.now(), line: null })
      waiting.push(e.id)
      next()
    }
  }

  open(mic, onEvent).then((opened) => {
    if (!on) return opened.close()
    ear = opened
    free.push(...opened.tracks.keys())
    next()
  }, () => { if (on) onError('start-failed') })

  return () => {
    on = false
    ear?.tell({ finish: true })
    if (!said.length) ear?.close()
  }
}

export function chromeSpeech(lang = spokenEnglish(), open = openEar): SpeechSource {
  const Ctor = ctor()
  let halt = () => {}
  return {
    name: 'chrome',
    supported: Boolean(Ctor) && isChrome(),
    start(track, onLine, onError) {
      halt()
      halt = () => {}
      if (!Ctor || !isChrome()) return onError('unsupported')
      if (track.readyState !== 'live') return onError('no-audio-track')
      halt = listenTo(Ctor, lang, open, track, onLine, onError)
    },
    stop() {
      halt()
      halt = () => {}
    },
  }
}
