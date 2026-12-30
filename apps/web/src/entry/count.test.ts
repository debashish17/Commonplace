import { describe, expect, it } from 'vitest'
import { faultLabel } from './count'

describe('what a fault is called', () => {
  it('is what the engine says of the code', () => {
    expect(faultLabel(new TypeError("Cannot read properties of undefined (reading 'name')"))).toBe("TypeError: Cannot read properties of undefined (reading 'nam")
    expect(faultLabel(new TypeError('Failed to fetch dynamically imported module: https://office.test/assets/Office-x.js'))).toBe('TypeError: Failed to fetch dynamically imported module: a fi')
  })
  it('says when a file did not load, not which', () => {
    expect(faultLabel(new Error('Could not load /assets/people/ann.glb: 404'))).toBe('Error: could not load a file')
  })
  it('never quotes a message that may hold a record, an address or a sign-in', () => {
    expect(faultLabel(new Error('Alex Morgan of Acme was not saved'))).toBe('Error')
    expect(faultLabel(new SyntaxError('Unexpected token A in JSON: "Acme Co"'))).toBe('SyntaxError')
    expect(faultLabel('ann@studio.test')).toBe('Something that is no error')
  })
})
