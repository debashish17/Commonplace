/**
 * What drawing people costs on the main thread: Body adds each person's animation time every
 * frame; `read` (dev hook __officeDebug.frameCost) averages it since the last read.
 */
let ms = 0
let people = 0
let animated = 0
let frames = 0
let lastFrame = -1

export const peopleStats = {
  count(visible: boolean, spent: number) {
    ms += spent
    people += 1
    if (visible) animated += 1
  },
  frame(id: number) {
    if (id !== lastFrame) { lastFrame = id; frames += 1 }
  },
  read() {
    const f = Math.max(frames, 1)
    const out = { frames, peoplePerFrame: people / f, animatedPerFrame: animated / f, animateMsPerFrame: ms / f }
    ms = 0; people = 0; animated = 0; frames = 0
    return out
  },
}
