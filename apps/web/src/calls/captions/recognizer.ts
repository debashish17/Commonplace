/**
 * The browser speech recognizer (P5-C, reworked for V2-3B.1): each participant captions
 * their own speech with the Web Speech API, bound to the *published LiveKit
 * microphone track* they explicitly consented to transcribe. Chrome binds audio via
 * `SpeechRecognition.start(audioTrack)` — the exact track is passed on the initial
 * start and on every engine restart, and `start()` is never called with no
 * arguments (no silent default-input fallback, ever).
 *
 * Support is gated conservatively and verified without probing live audio: a
 * SpeechRecognition constructor must exist in a Chromium/Chrome browser (the
 * engines that implement `start(track)`). On any other browser capture fails
 * closed — the engine is never started at all — and the caller shows a visible
 * explanation while the call stays usable. A throw from `start()` (e.g.
 * InvalidStateError for a stopped track) is surfaced via `onError` and clears
 * the active state. Speech text is never logged. No raw audio is stored.
 */

export type CaptionListener = (text: string, final: boolean) => void;

export interface CaptionRecognizer {
  /** The verified track-bound support gate passed (necessary and sufficient). */
  readonly supported: boolean;
  start(track: MediaStreamTrack | null): void;
  stop(): void;
}

export interface RecognizerOptions {
  lang?: string;
  onError?: (code: string) => void;
}

/** No usable live audio track was supplied (or it ended). */
export const NO_AUDIO_TRACK = "no-audio-track";
/** This browser/engine does not provide verified `start(track)` support. */
export const TRACK_BINDING_UNSUPPORTED = "track-binding-unsupported";
/** No SpeechRecognition constructor exists at all. */
export const RECOGNIZER_UNSUPPORTED = "unsupported";

/** The slice of the Web Speech API this module uses (it has no TS DOM types). */
interface SpeechResult {
  readonly isFinal: boolean;
  readonly length: number;
  readonly 0: { transcript: string };
}

interface SpeechEvent {
  readonly resultIndex: number;
  readonly results: ArrayLike<SpeechResult>;
}

interface WebSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  /** Chrome: bind capture to this exact audio track. Never called argument-less. */
  start(track: MediaStreamTrack): void;
  stop(): void;
  abort?: () => void;
}

type RecognitionCtor = new () => WebSpeechRecognition;

function constructorOf(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

/**
 * Conservative verified gate for `start(track)`: only Chromium-based Chrome
 * (including HeadlessChrome) is trusted; other Chromium forks that share the
 * UA token but not the speech implementation are excluded, and non-Chromium
 * engines (Safari/Firefox) never pass. Checking the UA + constructor sends no
 * audio and starts no engine, so unsupported browsers are never probed live.
 */
export function isChromiumChromeUserAgent(userAgent: string): boolean {
  if (!userAgent) return false;
  if (/Edg\/|OPR\/|SamsungBrowser\/|YaBrowser\//.test(userAgent)) return false;
  // Earlier Chromium versions may ignore the argument and open the default mic.
  const version = /\b(?:HeadlessChrome|Chrome|Chromium)\/(\d+)\b/.exec(userAgent);
  return version !== null && Number(version[1]) >= 135;
}

function hasVerifiedSupport(): boolean {
  if (!constructorOf()) return false;
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  return isChromiumChromeUserAgent(ua);
}

/** Verified track-bound support (constructor + conservative browser gate). */
export function isSpeechRecognitionSupported(): boolean {
  return hasVerifiedSupport();
}

function usableTrack(track: MediaStreamTrack | null): track is MediaStreamTrack {
  return !!track && track.kind === "audio" && track.readyState === "live" && track.enabled !== false;
}

function errorCode(err: unknown): string {
  // DOMException (the usual start() failure) is not an `Error` in every env.
  const name = (err as { name?: unknown } | null)?.name;
  return typeof name === "string" && name ? name : "start-failed";
}

export function createCaptionRecognizer(
  onSegment: CaptionListener,
  options: RecognizerOptions = {},
): CaptionRecognizer {
  const Ctor = constructorOf();
  const lang = options.lang ?? "en-US";
  let mic: WebSpeechRecognition | null = null;
  let boundTrack: MediaStreamTrack | null = null;
  let stopped = true;

  function failStart(code: string): void {
    stopped = true;
    boundTrack = null;
    options.onError?.(code);
  }

  function attach(recognizer: WebSpeechRecognition): void {
    recognizer.lang = lang;
    recognizer.continuous = true;
    recognizer.interimResults = true;
    recognizer.onresult = (event: SpeechEvent) => {
      if (stopped || !usableTrack(boundTrack)) return;
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (stopped) return;
        if (result.length > 0) onSegment(result[0].transcript, result.isFinal);
      }
    };
    recognizer.onerror = (event: { error: string }) => {
      if (stopped) return;
      // `no-speech` is expected lifecycle in continuous mode, not a failure:
      // Chrome fires it after ~8s of silence before any speech in the session
      // (and ends the session right after). The `onend` restart below rebinds
      // the same track, so a speaker whose first words come after a long
      // pause is still captured. Forwarding it would let the caller tear
      // capture down permanently — the missing-second-speaker failure
      // (V2-3B.1 second-speaker investigation, sandbox-isolated 2026-12-14).
      if (event.error === "no-speech") return;
      options.onError?.(event.error);
      // A denied microphone must not restart into a loop; the caller shows why
      // captions are off while the call itself stays usable.
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        stopped = true;
      }
    };
    recognizer.onend = () => {
      if (stopped) return;
      if (!usableTrack(boundTrack)) {
        failStart(NO_AUDIO_TRACK);
        return;
      }
      // Restarts pass the same bound track again — never a bare start().
      try {
        recognizer.start(boundTrack);
      } catch (err) {
        failStart(errorCode(err));
      }
    };
  }

  if (!Ctor) {
    return {
      supported: false,
      start: () => options.onError?.(RECOGNIZER_UNSUPPORTED),
      stop: () => undefined,
    };
  }
  if (!hasVerifiedSupport()) {
    return {
      supported: false,
      start: () => options.onError?.(TRACK_BINDING_UNSUPPORTED),
      stop: () => undefined,
    };
  }

  return {
    supported: true,
    start: (track: MediaStreamTrack | null) => {
      if (!usableTrack(track)) {
        options.onError?.(NO_AUDIO_TRACK);
        return;
      }
      stopped = false;
      boundTrack = track;
      if (!mic) {
        try {
          mic = new Ctor();
        } catch (err) {
          failStart(errorCode(err));
          return;
        }
        attach(mic);
      }
      try {
        mic.start(track);
      } catch (err) {
        // Surface the failure and clear active state (no half-started capture).
        failStart(errorCode(err));
      }
    },
    stop: () => {
      stopped = true;
      boundTrack = null;
      try {
        mic?.stop();
      } catch {
        // Already stopped; nothing to do.
      }
      try {
        mic?.abort?.();
      } catch {
        // Already stopped; nothing to do.
      }
    },
  };
}
