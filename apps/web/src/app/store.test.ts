import { beforeEach, expect, it } from 'vitest'
import { inOffice, useApp } from './store'

beforeEach(() => useApp.setState({ mode: 'office', section: 'home', stage: false, full: true }))

it('a full-screen meeting covers the 3D office, and going anywhere else ends it', () => {
  const app = useApp.getState()
  expect(inOffice(app)).toBe(false)
  const ways: [string, () => void][] = [
    ['the toggle', () => app.setMode('office')],
    ['a section', () => app.setSection('approvals')],
    ['a chat', () => app.openChannel('office')],
  ]
  for (const [way, go] of ways) {
    useApp.setState({ full: true })
    go()
    expect(useApp.getState().full, way).toBe(false)
  }
  app.setMode('office')
  expect(inOffice(useApp.getState())).toBe(true)
})
