import { useState } from 'react'
import Pal from './Pal'

/** The logo at the top of the workspace's rail, on its dark ground. Clicked, it sneezes: nothing more. */
export default function RailPal() {
  const [sneezes, setSneezes] = useState(0)
  return (
    <div className="rail-brand" aria-hidden="true" onClick={() => setSneezes((n) => n + 1)}>
      <Pal size={26} dark play={sneezes ? 'sneeze' : null} playKey={sneezes} />
    </div>
  )
}
