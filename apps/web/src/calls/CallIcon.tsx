const PATHS = {
  mic: 'M12 4a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-5 0v-5A2.5 2.5 0 0 1 12 4zM6.5 11.5a5.5 5.5 0 0 0 11 0M12 17v3',
  micOff: 'M14.5 9V6.5a2.5 2.5 0 0 0-5 0v5a2.5 2.5 0 0 0 3.4 2.3M6.5 11.5a5.5 5.5 0 0 0 9 4.2M17.5 11.5a5.5 5.5 0 0 1-.4 2M12 17v3M4.5 4.5l15 15',
  camera: 'M4.5 7h9A1.5 1.5 0 0 1 15 8.5v7a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 3 15.5v-7A1.5 1.5 0 0 1 4.5 7zM15 11l6-3v8l-6-3',
  add: 'M10 11.5a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM4 19.5a6 6 0 0 1 12 0M19 8v6M16 11h6',
  personal: 'M8 11V8.5a4 4 0 0 1 8 0V11M6 11h12v8.5H6z',
  business: 'M4 8.5h16V19H4zM9 8.5v-3h6v3M4 13h16',
  leave: 'M2.8 13a13.5 13.5 0 0 1 18.4 0l-1.6 3.6a1 1 0 0 1-1.3.5l-2.9-1.2a1 1 0 0 1-.6-1v-2.2a10.5 10.5 0 0 0-5.6 0v2.2a1 1 0 0 1-.6 1l-2.9 1.2a1 1 0 0 1-1.3-.5z',
  expand: 'M9.5 4.5h-5v5M14.5 4.5h5v5M9.5 19.5h-5v-5M14.5 19.5h5v-5',
  shrink: 'M4.5 9.5h5v-5M19.5 9.5h-5v-5M4.5 14.5h5v5M19.5 14.5h-5v5',
  fold: 'M6 12h12',
  faces: 'M5 5h5.5v5.5H5zM13.5 5H19v5.5h-5.5zM5 13.5h5.5V19H5zM13.5 13.5H19V19h-5.5z',
} as const

/** Line icons of the call controls, drawn like the rail's (RailIcon.tsx). */
export default function CallIcon({ id, size = 20 }: { id: keyof typeof PATHS; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[id]} />
    </svg>
  )
}
