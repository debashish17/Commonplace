import { expect, test } from 'vitest'
import measured from './measured.generated.json'
import { SCORE, WRONG, type Results } from './score'

const { ranOn, sets } = measured as Results
const checks = sets.flatMap((s) => s.checks.map((c) => ({ ...c, key: `${s.id} ${c.id}` })))

test('the front page says what the evaluation found', () => {
  expect(checks.length).toBe(SCORE.of)
  expect(checks.filter((c) => c.ok).length).toBe(SCORE.right)
  expect(new Date(ranOn).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })).toBe(SCORE.day)
})

test('every check that failed is explained, and only those', () => {
  expect(Object.keys(WRONG).sort()).toEqual(checks.filter((c) => !c.ok).map((c) => c.key).sort())
})
