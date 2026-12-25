/**
 * Real words for the front page: the demo's meeting (apps/server/src/demo/script.ts), and what the
 * live model wrote about it on 25 December 2026. The question was asked in three runs: while the
 * change was waiting, after it was approved, and after it was rejected.
 */
export type Decision = 'waiting' | 'approved' | 'rejected'

export const SAID: { by: string; words: string[]; meant?: boolean }[] = [
  { by: 'Priya Shah', words: ['The checkout redirect is fixed and tested, so that task is done.'] },
  { by: 'Theo Grant', words: ['Great. Acme also asked for one more week, because their spring campaign only starts on 15 February. ', 'Let’s move Go-live from 4 February to 11 February.'], meant: true },
  { by: 'Priya Shah', words: ['Agreed. Then I will have the launch checklist ready by 3 February.'] },
]

export const ANSWERS: Record<Decision, { claims: { text: string; sources: number[] }[]; sources: { title: string; text: string }[] }> = {
  waiting: {
    claims: [
      { text: 'Go-live for Website relaunch (Acme Co) is now due 4 Feb 2027.', sources: [1] },
      { text: 'A change is waiting for approval to move Go-live to 11 February 2027, and it has not been applied.', sources: [2] },
      { text: 'Theo Grant said Acme Co asked for one more week because the spring campaign starts on 15 February, and proposed moving Go-live from 4 February to 11 February.', sources: [3] },
    ],
    sources: [
      { title: 'Milestone: Go-live', text: 'Website relaunch (Acme Co): due 4 Feb 2027, upcoming.' },
      { title: 'Change waiting for approval', text: 'Due date: 4 Feb 2027 → 11 Feb 2027. It has not been applied.' },
      { title: 'Meeting about Acme Co', text: '25 Dec 2026, Acme room' },
    ],
  },
  approved: {
    claims: [
      { text: 'Go-live was moved from 4 February to 11 February.', sources: [1, 2] },
      { text: 'Acme Co asked for one more week because the spring campaign only starts on 15 February.', sources: [1, 2] },
    ],
    sources: [
      { title: 'Acme Co timeline', text: '25 Dec 2026, Website relaunch' },
      { title: 'Meeting about Acme Co', text: '25 Dec 2026, Acme room' },
    ],
  },
  rejected: {
    claims: [
      { text: 'Go-live is still due 4 Feb 2027.', sources: [1] },
      { text: 'A change to move Go-live to 11 February 2027 was rejected and was never applied.', sources: [2] },
      { text: 'Theo Grant said Acme Co asked for go-live to move because the spring campaign starts on 15 February.', sources: [3, 4] },
    ],
    sources: [
      { title: 'Milestone: Go-live', text: 'Website relaunch (Acme Co): due 4 Feb 2027, upcoming.' },
      { title: 'Rejected change', text: 'Rejected by Maya Patel on 25 Dec 2026. It was never applied.' },
      { title: 'Meeting about Acme Co', text: '25 Dec 2026, Acme room' },
      { title: 'Acme Co timeline', text: '25 Dec 2026, Website relaunch' },
    ],
  },
}
