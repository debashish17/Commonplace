/**
 * What the front page says about the last evaluation with the live model. The checks themselves
 * are in measured.generated.json (scripts/measured.mjs); score.test.ts holds the two together.
 */
export const SCORE = { right: 306, of: 313, day: '25 December 2026' }

/** One check of the evaluation. `held`: kept back while the app was improved. */
export type Check = { id: string; held: boolean; ok: boolean; q: string; a: string }
export type SetId = 'notes' | 'heard' | 'questions' | 'hard' | 'why' | 'errands'
export type Results = { ranOn: string; sets: { id: SetId; checks: Check[] }[] }

/** What went wrong, in words, for each check that failed. */
export const WRONG: Record<string, string> = {
  'notes d-16': 'It found the four changes, and proposed a fifth: a task for something said in passing.',
  'heard d-7': 'It proposed the task without its day. Chrome had not heard the day.',
  'heard h-3': 'It proposed a date that somebody had only wondered about.',
  'heard h-4': 'It found one of the two changes, and missed the one at the second client.',
  'questions d-history_change-11': 'The answer is right. The check looks for the words “Kick-off call held” and does not find them, so it counts as wrong.',
  'hard d-which_one-3': 'Ten projects have a go-live. It should have asked which one is meant.',
  'hard h-which_one-1': 'Two clients are called Foxglove. It should have asked which one is meant.',
}
