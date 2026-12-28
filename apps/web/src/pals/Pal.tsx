import { useEffect, useState } from 'react'
import './pals.css'

/**
 * The pals, the logo that moves (owner, 2026-12-28: the Commonplace Pals kit). Every file draws the logo
 * at the same place, x 0 to 232 and y -200 to 0; what differs is how much room around it the movement
 * takes (`box`, the file's viewBox). Each picture is laid over the logo by its box, so an animation
 * starts and stops exactly on the still logo under it.
 * With reduced motion turned on, the files themselves show the still logo.
 */
type Box = readonly [x: number, y: number, w: number, h: number]
const PALS = {
  bump: { file: 'bump.svg', box: [-150, -262, 532, 288], seconds: 5.4, loop: false },
  loading: { file: 'loading-loop.svg', box: [-37, -242, 308, 280], seconds: 3.4, loop: true },
  hello: { file: 'hello.svg', box: [-34, -254, 300, 272], seconds: 4.8, loop: false },
  sneeze: { file: 'sneeze.svg', box: [-150, -286, 532, 312], seconds: 4.8, loop: false },
  sizeSwap: { file: 'size-swap-loop.svg', box: [-84, -270, 400, 296], seconds: 5, loop: true },
  nap: { file: 'nap-loop.svg', box: [-94, -306, 420, 332], seconds: 6, loop: true },
  dance: { file: 'dance-loop.svg', box: [-109, -262, 450, 288], seconds: 2.4, loop: true },
  meltdown: { file: 'meltdown.svg', box: [-99, -252, 430, 278], seconds: 5.9, loop: false },
} as const satisfies Record<string, { file: string; box: Box; seconds: number; loop: boolean }>
export type PalName = keyof typeof PALS
/** How long one play lasts, in milliseconds. */
export const palMs = (name: PalName): number => PALS[name].seconds * 1000

const STILL = { file: 'soft.svg', box: [-14, -204, 268, 220] } as const
const STILL_DARK = { file: 'soft-no-shadow-on-dark.svg', box: [0, -200, 232, 200] } as const
/** The only file drawn for dark backgrounds; the others sit on light ones. */
const DARK: Partial<Record<PalName, string>> = { sneeze: 'sneeze-on-dark.svg' }

// A picture's animation starts when its document does, and the browser keeps one document per address,
// so a play-once file shown a second time would show its end. Each play gets an address of its own.
const texts = new Map<string, Promise<string>>()
async function freshCopy(file: string): Promise<string> {
  let text = texts.get(file)
  if (!text) {
    text = fetch(`/pals/${file}`).then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
    texts.set(file, text)
    text.catch(() => texts.delete(file))
  }
  return URL.createObjectURL(new Blob([await text], { type: 'image/svg+xml' }))
}

const placed = (box: Box, s: number) => ({ left: box[0] * s, top: (box[1] + 200) * s, width: box[2] * s, height: box[3] * s })

/**
 * The logo, `size` pixels tall, playing `play` (or still). A play-once animation stays on its last frame,
 * which is the logo; a looping one plays until `play` changes. Give a new `playKey` to play the same one again.
 */
export default function Pal({ size, play = null, playKey = 0, dark = false, className = '' }: { size: number; play?: PalName | null; playKey?: number; dark?: boolean; className?: string }) {
  const [shown, setShown] = useState<{ name: PalName; src: string } | null>(null)
  useEffect(() => {
    if (!play) { setShown(null); return }
    const pal = PALS[play]
    const file = (dark && DARK[play]) || pal.file
    if (pal.loop) { setShown({ name: play, src: `/pals/${file}` }); return }
    let src = ''
    let gone = false
    void freshCopy(file).then((url) => {
      src = url
      if (gone) URL.revokeObjectURL(url)
      else setShown({ name: play, src: url })
    }, () => {})
    return () => {
      gone = true
      if (src) setTimeout(() => URL.revokeObjectURL(src), 0)
    }
  }, [play, playKey, dark])
  const s = size / 200
  const still = dark ? STILL_DARK : STILL
  return (
    <span className={`pal ${className}`} style={{ width: 232 * s, height: size }} aria-hidden="true">
      {/* the still logo stays under the animation until it has arrived, so nothing ever blinks */}
      <img src={`/pals/${still.file}`} alt="" style={{ ...placed(still.box, s), visibility: shown ? 'hidden' : 'visible' }} />
      {shown && <img key={shown.src} src={shown.src} alt="" style={placed(PALS[shown.name].box, s)} />}
    </span>
  )
}
