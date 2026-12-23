import { useEffect, useRef } from 'react'

/** One camera track in a muted, inline video element (audio plays separately). */
export default function Video({ track, mirror, className }: { track: MediaStreamTrack; mirror?: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.srcObject = new MediaStream([track])
    void el.play().catch(() => undefined)
    return () => { el.srcObject = null }
  }, [track])
  return <video ref={ref} className={className} muted playsInline autoPlay style={mirror ? { transform: 'scaleX(-1)' } : undefined} />
}
