import type { Said } from '@office/shared'

export type Caption = Pick<Said, 'speaker' | 'text'>
/** A line as this browser heard it, and when. */
export type HeardLine = Said & { at: number }

/** What one person says in a row, in one piece: speech arrives cut at every small pause. */
export function turns(lines: readonly Caption[]): Caption[] {
  const out: Caption[] = []
  for (const l of lines) {
    const last = out.at(-1)
    if (last?.speaker === l.speaker) out[out.length - 1] = { ...last, text: `${last.text} ${l.text}` }
    else out.push(l)
  }
  return out
}
