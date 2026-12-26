import type { CSSProperties, ReactNode } from 'react'
import pictures from './pictures.generated.json'

type Name = keyof typeof pictures

/** Where a point of the office is on its picture, for whatever is put there. */
function at(name: Name, point: string): CSSProperties {
  const [left, top] = (pictures[name].points as Record<string, number[]>)[point] ?? [50, 50]
  return { left: `${left}%`, top: `${top}%` }
}

/**
 * A picture of the office, taken by the app itself (scripts/pictures.mjs), with notes placed on
 * points of the office. `sizes` is how wide it will be shown.
 */
export default function Picture({ name, alt, sizes, first = false, notes = {}, className = '', children }: { name: Name; alt: string; sizes: string; first?: boolean; notes?: Record<string, ReactNode>; className?: string; children?: ReactNode }) {
  const { width, height, widths } = pictures[name]
  const src = (w: number) => `/pictures/${name}-${w}.webp`
  return (
    <div className={`picture ${name} ${className}`.trim()}>
      <img src={src(widths[0])} srcSet={widths.map((w) => `${src(w)} ${w}w`).join(', ')} sizes={sizes} width={width} height={height}
        alt={alt} loading={first ? 'eager' : 'lazy'} fetchPriority={first ? 'high' : 'auto'} decoding="async" />
      {children}
      {Object.entries(notes).map(([point, note]) => <span key={point} className="on-picture" style={at(name, point)}>{note}</span>)}
    </div>
  )
}
