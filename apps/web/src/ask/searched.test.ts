import { describe, expect, it } from 'vitest'
import { searched } from './AskPanel'

describe('what an answer says it searched', () => {
  it('says how many it found, in words', () => {
    expect(searched('tasks blocked, for Acme Co (3)')).toBe('Searched tasks blocked, for Acme Co: 3 found')
    expect(searched('promises overdue, for Acme Co (0)')).toBe('Searched promises overdue, for Acme Co: none found')
    expect(searched('tasks (the first 50 of 80)')).toBe('Searched tasks: the first 50 of 80 found')
    expect(searched('changes waiting')).toBe('Searched changes waiting')
  })
})
