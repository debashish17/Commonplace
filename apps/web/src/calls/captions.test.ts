import { expect, it } from 'vitest'
import { turns } from './captions'

it('shows what one person says in a row as one caption', () => {
  const said = (speaker: string, text: string) => ({ callId: 'c', speaker, text })
  expect(turns([said('Theo', 'portal first'), said('Theo', 'the freeze moves'), said('Priya', 'okay'), said('Theo', 'good')]))
    .toEqual([said('Theo', 'portal first the freeze moves'), said('Priya', 'okay'), said('Theo', 'good')])
})
