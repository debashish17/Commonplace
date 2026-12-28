import { useEffect, useState } from 'react'
import Pal, { palMs } from './Pal'

/** Something worked: the pals dance twice, then stand still. Give a new `key` to dance again. */
export default function Dance({ size, className }: { size: number; className?: string }) {
  const [on, setOn] = useState(true)
  useEffect(() => {
    const done = setTimeout(() => setOn(false), palMs('dance') * 2)
    return () => clearTimeout(done)
  }, [])
  return <Pal size={size} play={on ? 'dance' : null} className={className} />
}
