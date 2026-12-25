import type { Section } from './store'

/** M11: line icons for the workspace rail (24 px grid, drawn with the text colour). */
const PATHS: Record<Section, string> = {
  home: 'M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z',
  myday: 'M12 4v2M12 18v2M4 12h2M18 12h2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M6.3 17.7l1.4-1.4M16.3 7.7l1.4-1.4M12 8.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z',
  clients: 'M4 20V8l6-3v15M10 20h10V10l-6-2M7 10h0M7 13h0M7 16h0M14 13h2M14 16h2',
  meetings: 'M4 6h16v10H9l-4 4v-4H4zM8 10h8M8 13h5',
  approvals: 'M5 12.5 9.5 17 19 7.5M4 4h16v16H4z',
  brain: 'M12 5a3 3 0 0 0-3 3 3 3 0 0 0-3 3 3 3 0 0 0 1 5 3 3 0 0 0 5 2V5zM12 5a3 3 0 0 1 3 3 3 3 0 0 1 3 3 3 3 0 0 1-1 5 3 3 0 0 1-5 2',
  admin: 'M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1',
}

export default function RailIcon({ id }: { id: Section }) {
  return (
    <svg className="ri-icon" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[id]} />
    </svg>
  )
}
