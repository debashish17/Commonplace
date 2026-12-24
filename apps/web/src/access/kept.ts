/**
 * Answers that several views share (clients, people, waiting changes). Views that open together
 * make one request, a view that opens later asks again, and a newer answer reaches every view
 * that shows it, so a badge and its list never disagree.
 */
type Load<T> = () => Promise<T>
type Kept = { v: number; who: string | undefined; at: number | null; work: Promise<unknown>; data: unknown }

/** How long an answer also serves views that open after it came. */
export const FRESH_MS = 3_000

const kept = new WeakMap<Load<unknown>, Kept>()
const views = new WeakMap<Load<unknown>, Set<(data: unknown) => void>>()

/** What to show until a new answer is here: the last one, if it was the same person's. */
export function lastAnswer<T>(load: Load<T>, who: string | undefined): T | null {
  const had = kept.get(load)
  return had && had.who === who ? had.data as T | null : null
}

/** The answer for this person after change `v`: the one on its way or just in, or a new one. */
export function sharedAnswer<T>(load: Load<T>, v: number, who: string | undefined, now: () => number = Date.now): Promise<T> {
  const had = kept.get(load)
  if (had && had.v === v && had.who === who && (had.at === null || now() - had.at < FRESH_MS)) return had.work as Promise<T>
  const entry: Kept = { v, who, at: null, work: load(), data: lastAnswer(load, who) }
  kept.set(load, entry)
  entry.work.then(
    (data) => {
      entry.at = now()
      entry.data = data
      if (kept.get(load) === entry) for (const show of views.get(load) ?? []) show(data)
    },
    () => { if (kept.get(load) === entry) kept.delete(load) },
  )
  return entry.work as Promise<T>
}

/** Be shown every newer answer; returns how to stop. */
export function watchAnswers<T>(load: Load<T>, show: (data: T) => void): () => void {
  const all = views.get(load) ?? new Set()
  views.set(load, all)
  all.add(show as (data: unknown) => void)
  return () => { all.delete(show as (data: unknown) => void) }
}
