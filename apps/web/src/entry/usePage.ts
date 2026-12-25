import { useEffect } from 'react'

/** A page outside the office: it scrolls, and says what it is in the tab. */
export function usePage(title: string): void {
  useEffect(() => {
    const before = document.title
    document.title = title
    document.documentElement.classList.add('page')
    return () => {
      document.title = before
      document.documentElement.classList.remove('page')
    }
  }, [title])
}
