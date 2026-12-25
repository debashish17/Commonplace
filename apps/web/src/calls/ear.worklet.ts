import { Ear } from './ear'

/** The Ear on the audio thread: the microphone comes in, and each output goes to a listener. */
declare const sampleRate: number
declare class AudioWorkletProcessor { readonly port: MessagePort }
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void

export type ToEar = { play: number; id: number; part?: number } | { forget: number } | { finish: true }

registerProcessor('ear', class extends AudioWorkletProcessor {
  private readonly ear = new Ear(sampleRate)

  constructor() {
    super()
    this.port.onmessage = ({ data }: MessageEvent<ToEar>) => {
      if ('play' in data) this.ear.play(data.play, data.id, data.part)
      else if ('forget' in data) this.ear.forget(data.forget)
      else this.ear.finish()
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const mic = inputs[0]?.[0]
    if (mic) for (const event of this.ear.hear(mic)) this.port.postMessage(event)
    outputs.forEach(([out], i) => {
      const event = this.ear.fill(i, out)
      if (event) this.port.postMessage(event)
    })
    return true
  }
})
