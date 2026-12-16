// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NO_AUDIO_TRACK,
  TRACK_BINDING_UNSUPPORTED,
  createCaptionRecognizer,
  isChromiumChromeUserAgent,
  isSpeechRecognitionSupported,
} from "./recognizer.js";

const CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36";
const SAFARI_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";
const ORIGINAL_UA = globalThis.navigator?.userAgent ?? "";

interface MockResultEvent {
  resultIndex: number;
  results: { isFinal: boolean; 0: { transcript: string }; length: number }[];
}

function fakeTrack(overrides: Record<string, unknown> = {}): MediaStreamTrack {
  return {
    kind: "audio",
    readyState: "live",
    enabled: true,
    muted: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    stop: vi.fn(),
    ...overrides,
  } as unknown as MediaStreamTrack;
}

/**
 * A scriptable `SpeechRecognition` mirroring Chrome's real API: `start(track)`
 * records every argument it was called with, so tests can prove the exact
 * published track was passed every time and `start()` was never called blind.
 */
class MockRecognition {
  static instances: MockRecognition[] = [];

  lang = "";
  continuous = false;
  interimResults = false;
  onresult: ((event: MockResultEvent) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  /** Every argument passed to start(), in order (undefined = called blind). */
  startedWith: unknown[] = [];
  stops = 0;
  throwOnStart: Error | null = null;

  constructor() {
    MockRecognition.instances.push(this);
  }

  start(track?: MediaStreamTrack): void {
    this.startedWith.push(track);
    if (this.throwOnStart) throw this.throwOnStart;
  }

  stop(): void {
    this.stops += 1;
  }

  emit(text: string, isFinal: boolean): void {
    this.onresult?.({ resultIndex: 0, results: [{ isFinal, 0: { transcript: text }, length: 1 }] });
  }

  end(): void {
    this.onend?.();
  }

  fail(error: string): void {
    this.onerror?.({ error });
  }
}

function install(ua: string): void {
  MockRecognition.instances = [];
  vi.stubGlobal("window", { SpeechRecognition: MockRecognition });
  Object.defineProperty(globalThis.navigator, "userAgent", {
    value: ua,
    configurable: true,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.defineProperty(globalThis.navigator, "userAgent", {
    value: ORIGINAL_UA,
    configurable: true,
  });
});

describe("browser support gate (verified, no live probing)", () => {
  it("never starts recognition on Chrome versions predating the audioTrack overload", () => {
    expect(isChromiumChromeUserAgent(CHROME_UA.replace("Chrome/139", "Chrome/135"))).toBe(true);
    install(CHROME_UA.replace("Chrome/139", "Chrome/134"));
    const errors: string[] = [];
    const recognizer = createCaptionRecognizer(() => undefined, { onError: (code) => errors.push(code) });
    recognizer.start(fakeTrack());
    expect(errors).toEqual([TRACK_BINDING_UNSUPPORTED]);
    expect(MockRecognition.instances).toHaveLength(0);
  });

  it("accepts Chromium/Chrome UAs and rejects others conservatively", () => {
    expect(isChromiumChromeUserAgent(CHROME_UA)).toBe(true);
    expect(isChromiumChromeUserAgent(CHROME_UA.replace("Chrome/", "HeadlessChrome/"))).toBe(true);
    expect(isChromiumChromeUserAgent(SAFARI_UA)).toBe(false);
    expect(isChromiumChromeUserAgent(`${CHROME_UA} Edg/139.0.0.0`)).toBe(false);
    expect(isChromiumChromeUserAgent("")).toBe(false);
  });

  it("fails closed on a non-Chrome engine without constructing or probing it", () => {
    install(SAFARI_UA);
    expect(isSpeechRecognitionSupported()).toBe(false);
    const errors: string[] = [];
    const recognizer = createCaptionRecognizer(() => undefined, {
      onError: (code) => errors.push(code),
    });
    expect(recognizer.supported).toBe(false);
    recognizer.start(fakeTrack());
    expect(errors).toEqual([TRACK_BINDING_UNSUPPORTED]);
    // No engine was even constructed, let alone started with live audio.
    expect(MockRecognition.instances).toHaveLength(0);
  });
});

describe("track-bound caption recognizer (V2-3B.1)", () => {
  it("is unsupported with no Web Speech API at all", () => {
    install(CHROME_UA);
    vi.stubGlobal("window", {});
    const errors: string[] = [];
    const recognizer = createCaptionRecognizer(() => undefined, {
      onError: (code) => errors.push(code),
    });
    expect(recognizer.supported).toBe(false);
    expect(() => {
      recognizer.start(fakeTrack());
      recognizer.stop();
    }).not.toThrow();
    expect(errors).toEqual(["unsupported"]);
  });

  it("passes the exact track to start(track) and streams segments; never starts blind", () => {
    install(CHROME_UA);
    const segments: { text: string; final: boolean }[] = [];
    const recognizer = createCaptionRecognizer((text, final) => segments.push({ text, final }), {
      lang: "en-US",
    });
    expect(recognizer.supported).toBe(true);
    const track = fakeTrack();
    recognizer.start(track);

    expect(MockRecognition.instances).toHaveLength(1);
    const mic = MockRecognition.instances[0];
    expect(mic.startedWith).toEqual([track]);
    expect(mic.continuous).toBe(true);
    expect(mic.interimResults).toBe(true);
    expect(mic.lang).toBe("en-US");

    mic.emit("moving go-", false);
    mic.emit("moving go-live", true);
    expect(segments).toEqual([
      { text: "moving go-", final: false },
      { text: "moving go-live", final: true },
    ]);
  });

  it("fails closed on a missing, ended, disabled or non-audio track without starting", () => {
    install(CHROME_UA);
    const errors: string[] = [];
    const recognizer = createCaptionRecognizer(() => undefined, {
      onError: (code) => errors.push(code),
    });
    recognizer.start(null);
    recognizer.start(fakeTrack({ readyState: "ended" }));
    recognizer.start(fakeTrack({ enabled: false }));
    recognizer.start(fakeTrack({ kind: "video" }));
    expect(errors).toEqual([NO_AUDIO_TRACK, NO_AUDIO_TRACK, NO_AUDIO_TRACK, NO_AUDIO_TRACK]);
    expect(MockRecognition.instances).toHaveLength(0);
  });

  it("restarts pass the same track again on engine end — never a bare start()", () => {
    install(CHROME_UA);
    const errors: string[] = [];
    const recognizer = createCaptionRecognizer(() => undefined, {
      onError: (code) => errors.push(code),
    });
    const track = fakeTrack();
    recognizer.start(track);
    const mic = MockRecognition.instances[0];

    mic.end(); // Chrome pauses the engine on silence; the call continues.
    expect(mic.startedWith).toEqual([track, track]);

    mic.fail("not-allowed");
    expect(errors).toEqual(["not-allowed"]);
    mic.end(); // denied: never restart into a loop.
    expect(mic.startedWith).toEqual([track, track]);

    recognizer.stop();
    expect(mic.stops).toBeGreaterThanOrEqual(1);
    mic.end();
    expect(mic.startedWith).toEqual([track, track]);
  });

  it("treats no-speech as lifecycle, not failure: no onError and capture survives the end restart", () => {
    // Regression (V2-3B.1 second-speaker): Chrome fires `no-speech` after
    // ~8s of silence before any speech in the session, then ends. A speaker
    // whose first words follow a long pause must still be captured — the
    // error must not reach the caller (which would tear capture down).
    install(CHROME_UA);
    const errors: string[] = [];
    const segments: { text: string; final: boolean }[] = [];
    const recognizer = createCaptionRecognizer((text, final) => segments.push({ text, final }), {
      onError: (code) => errors.push(code),
    });
    const track = fakeTrack();
    recognizer.start(track);
    const mic = MockRecognition.instances[0];

    mic.fail("no-speech");
    expect(errors).toEqual([]);

    mic.end(); // session end after the error: restart with the same track.
    expect(mic.startedWith).toEqual([track, track]);

    mic.emit("words after the long pause", true);
    expect(segments).toEqual([{ text: "words after the long pause", final: true }]);
    expect(errors).toEqual([]);
  });

  it("surfaces a thrown start as an error and clears active state", () => {
    install(CHROME_UA);
    const errors: string[] = [];
    const segments: string[] = [];
    const recognizer = createCaptionRecognizer((text) => segments.push(text), {
      onError: (code) => errors.push(code),
    });
    const track = fakeTrack();
    recognizer.start(track);
    const mic = MockRecognition.instances[0];
    mic.emit("before failure", true);

    mic.throwOnStart = new DOMException("track stopped", "InvalidStateError");
    mic.end(); // restart attempt throws synchronously
    expect(errors).toEqual(["InvalidStateError"]);

    // Active state cleared: late segments and further ends do nothing.
    mic.emit("after failure", true);
    mic.end();
    expect(segments).toEqual(["before failure"]);
    expect(mic.startedWith).toEqual([track, track]); // initial + the throwing restart
  });

  it("drops segments after stop (fencing)", () => {
    install(CHROME_UA);
    const segments: string[] = [];
    const recognizer = createCaptionRecognizer((text) => segments.push(text));
    recognizer.start(fakeTrack());
    const mic = MockRecognition.instances[0];
    mic.emit("before stop", true);
    recognizer.stop();
    mic.emit("after stop", true);
    expect(segments).toEqual(["before stop"]);
  });

  it("drops segments once the bound track is no longer live", () => {
    install(CHROME_UA);
    const segments: string[] = [];
    const recognizer = createCaptionRecognizer((text) => segments.push(text));
    const track = fakeTrack();
    recognizer.start(track);
    const mic = MockRecognition.instances[0];
    (track as unknown as { readyState: string }).readyState = "ended";
    mic.emit("from a dead track", true);
    expect(segments).toEqual([]);
  });
});
