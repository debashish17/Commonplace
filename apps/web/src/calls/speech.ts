/**
 * Speech to text behind a switchable interface (M5, Q39). Each person captions their own speech:
 * the source listens to *their published microphone track* only, and reports final lines.
 * Chrome's built-in recognition is the one source today; another (a hosted model) can replace it
 * by implementing SpeechSource. Speech text is never logged and no audio is stored.
 */
export interface SpeechSource {
  readonly name: string
  /** False when this browser cannot caption a given track; calls still work. */
  readonly supported: boolean
  start(track: MediaStreamTrack, onLine: (text: string, final: boolean) => void, onError: (code: string) => void): void
  stop(): void
}

type Result = { isFinal: boolean; 0: { transcript: string } }
type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((e: { resultIndex: number; results: ArrayLike<Result> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  /** Chrome: listen to this exact track. Never started without one (no default microphone). */
  start(track: MediaStreamTrack): void
  stop(): void
}
type RecognitionCtor = new () => Recognition

function ctor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

/** Only Chrome binds recognition to a given track; other browsers are not trusted with it. */
const isChrome = () => typeof navigator !== 'undefined' && /\b(?:Chrome|HeadlessChrome)\/\d+/.test(navigator.userAgent) && !/\b(?:Edg|OPR|Brave)\//.test(navigator.userAgent)

export function chromeSpeech(lang = 'en-US'): SpeechSource {
  const Ctor = ctor()
  let engine: Recognition | null = null
  let running = false
  return {
    name: 'chrome',
    supported: Boolean(Ctor) && isChrome(),
    start(track, onLine, onError) {
      if (!Ctor || !isChrome()) return onError('unsupported')
      if (track.readyState !== 'live') return onError('no-audio-track')
      running = true
      const boot = () => {
        if (!running || track.readyState !== 'live') return
        const r = new Ctor()
        r.lang = lang
        r.continuous = true
        r.interimResults = true
        r.onresult = (e) => {
          for (let i = e.resultIndex; i < e.results.length; i += 1) {
            const res = e.results[i]
            const text = res[0].transcript.trim()
            if (text) onLine(text, res.isFinal)
          }
        }
        r.onerror = (e) => { if (e.error !== 'no-speech' && e.error !== 'aborted') onError(e.error) }
        // Chrome ends a session after silence; keep listening while the call is business.
        r.onend = () => { if (running) setTimeout(boot, 250) }
        engine = r
        try {
          r.start(track)
        } catch {
          running = false
          onError('start-failed')
        }
      }
      boot()
    },
    stop() {
      running = false
      engine?.stop()
      engine = null
    },
  }
}
