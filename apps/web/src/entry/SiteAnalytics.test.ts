import { describe, expect, it } from 'vitest'
import { onlyPage } from './SiteAnalytics'

const sent = (address: string) => onlyPage({ type: 'pageview', url: `https://office.test${address}` })?.url

describe('what Vercel Web Analytics is told', () => {
  it('is the page, not the record open in it', () => {
    expect(sent('/')).toBe('https://office.test/')
    expect(sent('/pricing/')).toBe('https://office.test/pricing')
    expect(sent('/office/clients/3f2a')).toBe('https://office.test/office')
  })
  it('never has what a sign-in, a consent request or an invitation carries', () => {
    expect(sent('/office#access_token=a.b.c&refresh_token=d')).toBe('https://office.test/office')
    expect(sent('/oauth/consent?authorization_id=abc')).toBe('https://office.test/oauth/consent')
    expect(sent('/demo#with=abcdefgh23456789')).toBe('https://office.test/demo')
  })
  it('names no made-up address, and leaves the operator out', () => {
    expect(sent('/ann@studio.test')).toBe('https://office.test/not-found')
    expect(sent('/operator')).toBeUndefined()
  })
})
