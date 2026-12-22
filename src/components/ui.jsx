import { Check, Copy } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { copyText } from '../lib/clipboard.js'

export const cx = (...values) => values.filter(Boolean).join(' ')

export const SEVERITY_STYLES = {
  critical: { text: 'text-rose-300', badge: 'bg-rose-500/10 text-rose-300 ring-rose-500/25', dot: 'bg-rose-500', hex: '#f43f5e' },
  high: { text: 'text-orange-300', badge: 'bg-orange-500/10 text-orange-300 ring-orange-500/25', dot: 'bg-orange-500', hex: '#f97316' },
  medium: { text: 'text-amber-300', badge: 'bg-amber-500/10 text-amber-300 ring-amber-500/25', dot: 'bg-amber-400', hex: '#fbbf24' },
  low: { text: 'text-sky-300', badge: 'bg-sky-500/10 text-sky-300 ring-sky-500/25', dot: 'bg-sky-400', hex: '#38bdf8' },
  info: { text: 'text-zinc-400', badge: 'bg-zinc-500/10 text-zinc-400 ring-zinc-500/25', dot: 'bg-zinc-500', hex: '#71717a' },
}

export function Badge({ tone = 'info', className, children }) {
  const style = SEVERITY_STYLES[tone]?.badge ?? tone
  return (
    <span className={cx('inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] leading-4 font-medium ring-1 ring-inset', style, className)}>
      {children}
    </span>
  )
}

export function Panel({ className, children, ...props }) {
  return (
    <section className={cx('rounded-xl border border-line bg-panel', className)} {...props}>
      {children}
    </section>
  )
}

export function PanelHeader({ icon: Icon, title, aside, className }) {
  return (
    <header className={cx('flex min-h-10 items-center gap-2 border-b border-line px-3 py-1.5', className)}>
      {Icon && <Icon className="size-3.5 text-zinc-500" />}
      <h2 className="text-[12px] font-medium tracking-tight text-zinc-200">{title}</h2>
      <div className="ml-auto flex items-center gap-1.5">{aside}</div>
    </header>
  )
}

export function Tabs({ value, onChange, items, className }) {
  return (
    <div role="tablist" className={cx('flex max-w-full min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]', className)}>
      {items.map((item) => (
        <button
          key={item.id}
          role="tab"
          type="button"
          aria-selected={value === item.id}
          onClick={() => onChange(item.id)}
          className={cx(
            'flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] font-medium whitespace-nowrap transition-colors duration-150',
            value === item.id ? 'bg-white/8 text-zinc-100' : 'text-zinc-500 hover:bg-white/4 hover:text-zinc-300',
          )}
        >
          {item.icon && <item.icon className="size-3.5" />}
          {item.label}
          {item.count !== undefined && <span className="rounded bg-white/6 px-1 text-[10px] text-zinc-400 tabular-nums">{item.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function CopyButton({ text, label = 'Copy', className, variant = 'ghost' }) {
  const [state, setState] = useState('idle')
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])

  async function copy() {
    const ok = await copyText(text)
    setState(ok ? 'copied' : 'failed')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setState('idle'), 1600)
  }

  const Icon = state === 'copied' ? Check : Copy
  return (
    <button
      type="button"
      onClick={copy}
      aria-live="polite"
      className={cx(
        'inline-flex shrink-0 items-center gap-1.5 rounded-md text-[11px] font-medium transition-all duration-150 active:scale-[0.97]',
        variant === 'primary' ? 'bg-zinc-100 px-2.5 py-1.5 text-zinc-900 hover:bg-white' : 'px-1.5 py-1 text-zinc-400 hover:bg-white/8 hover:text-zinc-100',
        className,
      )}
    >
      <Icon className={cx('size-3.5', state === 'copied' && variant !== 'primary' && 'text-emerald-400')} />
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : label}
    </button>
  )
}

export function EmptyState({ icon: Icon, title, children }) {
  return (
    <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      {Icon && <Icon className="size-6 text-zinc-600" />}
      <p className="text-[13px] font-medium text-zinc-300">{title}</p>
      {children && <p className="max-w-64 text-[12px] leading-relaxed text-zinc-500">{children}</p>}
    </div>
  )
}

/** Renders `backtick` segments in engine messages as inline code. */
export function Inline({ text }) {
  return String(text ?? '')
    .split(/(`[^`]+`)/g)
    .map((part, i) =>
      part.startsWith('`') && part.endsWith('`') && part.length > 2 ? (
        <code key={i} className="rounded bg-white/6 px-1 py-px font-mono text-[0.9em] break-words text-zinc-200">
          {part.slice(1, -1)}
        </code>
      ) : (
        part
      ),
    )
}
