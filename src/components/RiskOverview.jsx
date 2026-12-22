import { useEffect, useRef, useState } from 'react'
import { LEVELS } from '../engine/severity.js'
import { cx, Panel, SEVERITY_STYLES } from './ui.jsx'

const LEVEL_TONE = { critical: 'critical', high: 'high', moderate: 'medium', low: 'low' }
const EMERALD = { hex: '#34d399', text: 'text-emerald-300' }

/** Ease the displayed number towards the new score. */
function useCountUp(target, duration = 650) {
  const [value, setValue] = useState(target)
  const current = useRef(target)
  useEffect(() => {
    const from = current.current
    const start = performance.now()
    let frame
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration)
      current.current = from + (target - from) * (1 - (1 - t) ** 3)
      setValue(Math.round(current.current))
      if (t < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [target, duration])
  return value
}

function Gauge({ score, color }) {
  const radius = 34
  const circumference = 2 * Math.PI * radius
  const shown = useCountUp(score)
  return (
    <div className="relative size-[84px] shrink-0" role="meter" aria-label="Risk score" aria-valuemin={0} aria-valuemax={100} aria-valuenow={score}>
      <svg viewBox="0 0 84 84" className="size-full -rotate-90">
        <circle cx="42" cy="42" r={radius} fill="none" stroke="rgb(255 255 255 / 0.07)" strokeWidth="7" />
        <circle
          cx="42"
          cy="42"
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - score / 100)}
          style={{ transition: 'stroke-dashoffset 700ms cubic-bezier(0.2,0.7,0.2,1), stroke 300ms', opacity: score ? 1 : 0 }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[24px] leading-6 font-semibold tracking-tight tabular-nums" data-testid="risk-score">
          {shown}
        </span>
        <span className="text-[9px] tracking-wider text-zinc-500">/ 100</span>
      </div>
    </div>
  )
}

function Stat({ label, value, tone, onClick }) {
  return (
    <button type="button" onClick={onClick} disabled={!onClick} className="min-w-0 rounded-lg border border-line bg-white/2 px-2.5 py-1.5 text-left transition-colors enabled:hover:border-line-strong enabled:hover:bg-white/5">
      <span className={cx('block text-[17px] leading-6 font-semibold tabular-nums', tone)}>{value}</span>
      <span className="block truncate text-[10.5px] text-zinc-500">{label}</span>
    </button>
  )
}

export default function RiskOverview({ result, onOpen }) {
  const { score, stats, services } = result
  const level = LEVELS[score.level]
  const tone = score.value === 0 ? EMERALD : SEVERITY_STYLES[LEVEL_TONE[score.level]]
  const serviceCount = services.length

  return (
    <Panel className="flex flex-wrap items-center gap-3 p-3" aria-label="Risk summary">
      <Gauge score={score.value} color={tone.hex} />
      <div className="min-w-40 flex-1">
        <p className={cx('text-[15px] font-semibold tracking-tight', tone.text)}>{score.value === 0 ? 'No risk detected' : level.label}</p>
        <p className="text-[12px] text-zinc-400">{score.value === 0 ? 'Nothing breaking was found' : level.verdict}</p>
        <p className="mt-1 font-mono text-[10.5px] text-zinc-500">
          {stats.files} file{stats.files === 1 ? '' : 's'} · <span className="text-emerald-400/90">+{stats.additions}</span> <span className="text-rose-400/90">−{stats.deletions}</span>
          {stats.generated > 0 && <span title="Lockfiles and generated code are not analyzed"> · {stats.generated} generated skipped</span>}
        </p>
      </div>
      <div className="grid w-full grid-cols-3 gap-1.5 sm:w-auto sm:min-w-[300px]">
        <Stat label="Breaking changes" value={stats.breaking} tone={stats.breaking ? 'text-rose-300' : ''} onClick={() => onOpen('warnings')} />
        <Stat label="Broken consumers" value={stats.broken} tone={stats.broken ? 'text-orange-300' : ''} onClick={() => onOpen('downstream')} />
        <Stat label="Services affected" value={serviceCount} onClick={() => onOpen('downstream')} />
      </div>
    </Panel>
  )
}
