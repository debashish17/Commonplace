import { useLayoutEffect, useRef, useState } from 'react'

/** The room an element has inside its padding, as it changes: give `ref` to the element. */
export function useSpace() {
  const ref = useRef<HTMLDivElement>(null)
  const [space, setSpace] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const watch = new ResizeObserver(([entry]) => setSpace({ width: entry.contentRect.width, height: entry.contentRect.height }))
    watch.observe(ref.current!)
    return () => watch.disconnect()
  }, [])
  return { ref, ...space }
}
