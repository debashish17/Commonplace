import Pal from '../pals/Pal'
import './loading.css'

/** The loading screen itself: the name, a bar and the step. Also shown while the office's script is on its way. */
export default function LoadingCard({ step, pct, leaving = false }: { step: string; pct: number; leaving?: boolean }) {
  return (
    <div className={leaving ? 'office-loading leaving' : 'office-loading'} data-testid="office-loading">
      <div className="office-loading-body">
        {/* the pals go round and round while the office comes (owner, 2026-12-28) */}
        <Pal size={56} play="loading" className="office-loading-pal" />
        <p className="office-loading-name">Commonplace</p>
        <div
          className="office-loading-track"
          role="progressbar"
          aria-label="Loading the office"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <span style={{ transform: `scaleX(${pct / 100})` }} />
        </div>
        <p className="office-loading-step" role="status" aria-live="polite">
          <span>{step}</span>
          <span className="office-loading-pct">{pct}%</span>
        </p>
      </div>
    </div>
  )
}
