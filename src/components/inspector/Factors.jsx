import { Gauge } from 'lucide-react'
import { cx, EmptyState } from '../ui.jsx'

export default function Factors({ score }) {
  if (!score.factors.length) {
    return (
      <EmptyState icon={Gauge} title="Score is 0">
        No risk factors apply to this change.
      </EmptyState>
    )
  }
  return (
    <div className="p-3">
      <ul className="space-y-3">
        {score.factors.map((factor, i) => (
          <li key={`${factor.id}-${i}`}>
            <div className="flex items-baseline gap-2 text-[12px]">
              <span className="shrink-0 text-zinc-300">{factor.label}</span>
              <span className="min-w-0 truncate text-[11px] text-zinc-500" title={factor.detail}>
                {factor.detail}
              </span>
              <span className={cx('ml-auto shrink-0 font-mono tabular-nums', factor.points < 0 ? 'text-emerald-400' : 'text-zinc-200')}>
                {factor.points > 0 ? '+' : ''}
                {factor.points}
              </span>
            </div>
            <div className="mt-1.5 h-px bg-line">
              <div className={cx('h-px', factor.points < 0 ? 'bg-emerald-400' : 'bg-rose-400')} style={{ width: `${Math.min(100, (Math.abs(factor.points) / factor.cap) * 100)}%` }} />
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-4 border-t pt-2.5 text-[11px] leading-4 text-zinc-500">
        Each factor is capped (the line shows its share of the cap) and the total is clamped to 0–100. These are static heuristics: they read the diff and the repo context, not your runtime.
      </p>
    </div>
  )
}
