import { OUTPUTS, type EarEvent } from './ear'
import type { ToEar } from './ear.worklet'
import earUrl from './ear.worklet.ts?worker&url'

export type EarHandle = {
  /** One track for each listener. */
  tracks: MediaStreamTrack[]
  tell(message: ToEar): void
  close(): void
}

/** Puts an Ear on a microphone. Nothing is played aloud or stored. */
export async function openEar(mic: MediaStreamTrack, onEvent: (event: EarEvent) => void): Promise<EarHandle> {
  const ctx = new AudioContext({ sampleRate: 16_000 }) // speech needs no more
  try {
    await ctx.audioWorklet.addModule(earUrl)
    const ear = new AudioWorkletNode(ctx, 'ear', { channelCount: 1, channelCountMode: 'explicit', numberOfOutputs: OUTPUTS, outputChannelCount: Array<number>(OUTPUTS).fill(1) })
    ear.port.onmessage = ({ data }: MessageEvent<EarEvent>) => onEvent(data)
    ctx.createMediaStreamSource(new MediaStream([mic])).connect(ear)
    const tracks = Array.from({ length: OUTPUTS }, (_, i) => {
      const out = ctx.createMediaStreamDestination()
      ear.connect(out, i)
      return out.stream.getAudioTracks()[0]
    })
    return { tracks, tell: (message) => ear.port.postMessage(message), close: () => void ctx.close() }
  } catch (e) {
    void ctx.close()
    throw e
  }
}
