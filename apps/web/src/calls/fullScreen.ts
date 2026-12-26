import { useApp } from '../app/store'

/**
 * Your meeting over the whole screen (Q56). The view fills the window, and where the browser allows
 * it the window fills the screen. The two end together: the browser's own Escape brings back what
 * was there before, and so does going anywhere else in the app.
 */
export function enterFull(): void {
  useApp.setState({ full: true })
  void document.documentElement.requestFullscreen?.()?.then(() => { if (!useApp.getState().full) leaveBrowser() }, () => undefined)
}

export const leaveFull = (): void => useApp.setState({ full: false })

function leaveBrowser(): void {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
}

if (typeof document !== 'undefined') {
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) leaveFull() })
  useApp.subscribe((now, before) => { if (before.full && !now.full) leaveBrowser() })
}
