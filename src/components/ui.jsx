import { Check, Copy, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { copyText } from '../lib/clipboard.js'

export const cx = (...values) => values.filter(Boolean).join(' ')

// Zinc, emerald and rose only: rose means danger, and how much of it says how bad.
export const SEVERITY_STYLES = {
  critical: { text: 'text-rose-400', badge: 'border-rose-500/50 bg-rose-500/15 text-rose-300', dot: 'bg-rose-500', hex: '#f43f5e' },
  high: { text: 'text-rose-300', badge: 'border-rose-500/30 text-rose-300', dot: 'border border-rose-400 bg-rose-400/35', hex: '#fb7185' },
  medium: { text: 'text-zinc-200', badge: 'border-line-strong text-zinc-200', dot: 'bg-zinc-300', hex: '#d4d4d8' },
  low: { text: 'text-zinc-400', badge: 'border-line text-zinc-400', dot: 'bg-zinc-500', hex: '#71717a' },
  info: { text: 'text-zinc-500', badge: 'border-line text-zinc-500', dot: 'bg-zinc-700', hex: '#52525b' },
}

export const STATUS_STYLES = {
  added: { letter: 'A', className: 'text-emerald-400' },
  modified: { letter: 'M', className: 'text-zinc-400' },
  deleted: { letter: 'D', className: 'text-rose-400' },
  renamed: { letter: 'R', className: 'text-zinc-300' },
  snippet: { letter: 'S', className: 'text-zinc-400' },
  context: { letter: 'C', className: 'text-zinc-500' },
}

export function SeverityDot({ severity, className }) {
  return <span role="img" aria-label={`${severity} severity`} className={cx('inline-block size-[7px] shrink-0 rounded-full', SEVERITY_STYLES[severity].dot, className)} />
}

export function Badge({ tone = 'info', className, children }) {
  return (
    <span className={cx('inline-flex h-[18px] shrink-0 items-center gap-1 rounded-[4px] border px-1.5 text-[11px] leading-none font-medium whitespace-nowrap', SEVERITY_STYLES[tone]?.badge ?? tone, className)}>
      {children}
    </span>
  )
}

export function Kbd({ children }) {
  return <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border border-line px-1 font-sans text-[10.5px] text-zinc-400">{children}</kbd>
}

const VARIANTS = {
  primary: 'border-zinc-100 bg-zinc-100 text-zinc-950 hover:bg-white disabled:border-line disabled:bg-transparent disabled:text-zinc-600',
  secondary: 'border-line text-zinc-300 hover:border-line-strong hover:bg-hover hover:text-zinc-100 disabled:opacity-40',
  ghost: 'border-transparent text-zinc-400 hover:bg-hover hover:text-zinc-100 disabled:opacity-40',
}

export function Button({ variant = 'secondary', icon: Icon, className, children, ...props }) {
  return (
    <button type="button" className={cx('inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors', VARIANTS[variant], className)} {...props}>
      {Icon && <Icon className="size-3.5" />}
      {children}
    </button>
  )
}

export function IconButton({ label, icon: Icon, active, className, ...props }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={cx('grid size-7 shrink-0 place-items-center rounded-md transition-colors disabled:opacity-30', active ? 'bg-hover text-zinc-100' : 'text-zinc-500 hover:bg-hover hover:text-zinc-100', className)}
      {...props}
    >
      <Icon className="size-[15px]" />
    </button>
  )
}

/** A compact one-of-many switch. */
export function Segmented({ value, onChange, items, label, className }) {
  return (
    <div role="group" aria-label={label} className={cx('flex shrink-0 gap-px rounded-md border border-line p-px', className)}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={value === item.id}
          title={item.title}
          onClick={() => onChange(item.id)}
          className={cx('flex h-[22px] items-center gap-1.5 rounded-[5px] px-2 text-[11.5px] font-medium whitespace-nowrap transition-colors', value === item.id ? 'bg-hover text-zinc-100' : 'text-zinc-500 hover:text-zinc-200')}
        >
          {item.icon && <item.icon className="size-3.5" />}
          {item.label}
          {item.count !== undefined && <span className="text-zinc-500 tabular-nums">{item.count}</span>}
        </button>
      ))}
    </div>
  )
}

/** Underlined tabs, for switching what a whole pane shows. */
export function Tabs({ value, onChange, items, label }) {
  return (
    <div role="tablist" aria-label={label} className="flex h-9 shrink-0 items-stretch gap-3 overflow-x-auto border-b px-3 [scrollbar-width:none]">
      {items.map((item) => (
        <button
          key={item.id}
          role="tab"
          type="button"
          aria-selected={value === item.id}
          onClick={() => onChange(item.id)}
          className={cx('-mb-px flex items-center gap-1.5 border-b text-[12px] font-medium whitespace-nowrap transition-colors', value === item.id ? 'border-zinc-100 text-zinc-100' : 'border-transparent text-zinc-500 hover:text-zinc-200')}
        >
          {item.label}
          {item.count !== undefined && <span className="text-[11px] text-zinc-500 tabular-nums">{item.count}</span>}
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
      aria-label={label ? undefined : 'Copy'}
      className={cx('inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border px-1.5 text-[11.5px] font-medium transition-colors', VARIANTS[variant], className)}
    >
      <Icon className={cx('size-3.5', state === 'copied' && variant !== 'primary' && 'text-emerald-400')} />
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : label}
    </button>
  )
}

export function EmptyState({ icon: Icon, title, children }) {
  return (
    <div className="flex h-full min-h-32 flex-col items-center justify-center gap-1.5 px-6 py-8 text-center">
      {Icon && <Icon className="mb-1 size-5 text-zinc-600" />}
      <p className="text-[13px] font-medium text-zinc-300">{title}</p>
      {children && <p className="max-w-72 text-[12px] leading-relaxed text-zinc-500">{children}</p>}
    </div>
  )
}

export function SectionLabel({ className, children }) {
  return <h3 className={cx('text-[11px] font-medium tracking-[0.04em] text-zinc-500 uppercase', className)}>{children}</h3>
}

/** A modal built on the native dialog, which traps focus and restores it on close. */
export function Dialog({ open, onClose, title, children, footer, className }) {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    if (open && !dialog.open) dialog.showModal()
    else if (!open && dialog.open) dialog.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => e.target === ref.current && onClose()}
      className={cx('m-auto max-h-[min(86vh,900px)] w-[min(560px,calc(100vw-24px))] flex-col overflow-hidden rounded-lg border border-line-strong bg-canvas p-0 text-zinc-100 shadow-2xl shadow-black open:flex backdrop:bg-black/70', className)}
    >
      {open && (
        <>
          <header className="flex h-11 shrink-0 items-center gap-2 border-b pr-2 pl-4">
            <h2 className="text-[13px] font-semibold">{title}</h2>
            <IconButton label="Close" icon={X} onClick={onClose} className="ml-auto" />
          </header>
          {children}
          {footer && <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t px-4 py-2.5">{footer}</footer>}
        </>
      )}
    </dialog>
  )
}

/** Lets a long path wrap after a slash instead of mid-word or not at all. */
export const breakable = (text) => text.split('/').flatMap((part, i) => (i ? ['/', <wbr key={i} />, part] : [part]))

/** Renders `backtick` segments in engine messages as inline code. */
export function Inline({ text }) {
  return String(text ?? '')
    .split(/(`[^`]+`)/g)
    .map((part, i) =>
      part.startsWith('`') && part.endsWith('`') && part.length > 2 ? (
        <code key={i} className="rounded-[3px] border border-line px-1 font-mono text-[0.88em] break-words text-zinc-200">
          {breakable(part.slice(1, -1))}
        </code>
      ) : (
        part
      ),
    )
}
