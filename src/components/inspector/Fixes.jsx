import { Check, ChevronRight, CircleCheck, FileDiff } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import CodeBlock from '../code/CodeBlock.jsx'
import { Button, cx, EmptyState, Inline, SectionLabel, SeverityDot } from '../ui.jsx'
import AiFix from './AiFix.jsx'

const GROUPS = [
  { id: 'blocker', label: 'Blockers', tone: 'text-rose-400' },
  { id: 'required', label: 'Required before merge', tone: 'text-zinc-200' },
  { id: 'recommended', label: 'Recommended', tone: 'text-zinc-500' },
]

const toggle = (set, id) => {
  const next = new Set(set)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

function FixItem({ fix, finding, done, onToggle, open, onOpen, highlighted, onShowDiff, ...aiProps }) {
  const ref = useRef(null)
  useEffect(() => {
    if (highlighted) ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [highlighted])
  const callers = fix.consumers.filter((c) => c.path !== fix.file)

  return (
    <li ref={ref} data-fix={fix.id} className={cx('border-b last:border-b-0', highlighted && 'bg-hover')}>
      <div className="flex items-start gap-2 px-3 py-2">
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          aria-label={`Mark done: ${fix.title.replace(/`/g, '')}`}
          onClick={onToggle}
          className={cx('mt-0.5 grid size-[15px] shrink-0 place-items-center rounded-[4px] border transition-colors', done ? 'border-emerald-500 bg-emerald-500 text-black' : 'border-zinc-600 hover:border-zinc-300')}
        >
          {done && <Check className="size-3" strokeWidth={3.5} />}
        </button>
        <button type="button" onClick={onOpen} aria-expanded={open} className="flex min-w-0 flex-1 items-start gap-1.5 text-left">
          <span className="min-w-0 flex-1">
            <span className={cx('block text-[12.5px] leading-[18px]', done ? 'text-zinc-500 line-through' : 'text-zinc-200')}>
              <Inline text={fix.title} />
            </span>
            <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-500">
              <SeverityDot severity={fix.severity} />
              <span className="truncate font-mono">
                {fix.file.split('/').pop()}:{fix.line}
              </span>
              {callers.length > 0 && <span className="shrink-0">· {callers.length} caller{callers.length === 1 ? '' : 's'}</span>}
            </span>
          </span>
          <ChevronRight className={cx('mt-0.5 size-3.5 shrink-0 text-zinc-600 transition-transform', open && 'rotate-90')} />
        </button>
      </div>
      {open && (
        <div className="animate-fade space-y-2 pr-3 pb-3 pl-[35px]">
          {fix.detail && (
            <p className="text-[12px] leading-[18px] text-zinc-400">
              <Inline text={fix.detail} />
            </p>
          )}
          {fix.consumers.length > 0 && (
            <ul className="space-y-0.5">
              {fix.consumers.map((c) => (
                <li key={c.path} className="truncate font-mono text-[11px] text-zinc-500" title={`${c.path}:${c.line}`}>
                  ↳ {c.path}:{c.line}
                </li>
              ))}
            </ul>
          )}
          {fix.code && <CodeBlock code={fix.code} language={fix.lang} maxHeight="max-h-64" />}
          {finding && (
            <>
              <Button icon={FileDiff} onClick={() => onShowDiff(finding)}>
                Show in diff
              </Button>
              <AiFix finding={finding} {...aiProps} />
            </>
          )}
        </div>
      )}
    </li>
  )
}

export default function Fixes({ fixes, findings, focus, onShowDiff, ...aiProps }) {
  const [done, setDone] = useState(() => new Set())
  const [open, setOpen] = useState(() => new Set(fixes.filter((f) => f.code).slice(0, 1).map((f) => f.id)))
  useEffect(() => {
    if (focus) setOpen((current) => new Set(current).add(focus.id))
  }, [focus])

  if (!fixes.length) {
    return (
      <EmptyState icon={CircleCheck} title="Nothing to fix">
        No required changes were derived from this diff.
      </EmptyState>
    )
  }
  return (
    <div>
      <div className="border-b px-3 py-2.5">
        <div className="mb-1.5 flex items-center justify-between text-[11.5px] text-zinc-500">
          <span>Checklist from the findings</span>
          <span className="tabular-nums">
            {done.size}/{fixes.length} done
          </span>
        </div>
        <div className="h-px bg-line">
          <div className="h-px bg-emerald-400 transition-[width] duration-300" style={{ width: `${(done.size / fixes.length) * 100}%` }} />
        </div>
      </div>
      {GROUPS.map((group) => {
        const items = fixes.filter((f) => f.priority === group.id)
        if (!items.length) return null
        return (
          <section key={group.id}>
            <SectionLabel className={cx('border-b px-3 py-1.5', group.tone)}>
              {group.label} <span className="text-zinc-600">{items.length}</span>
            </SectionLabel>
            <ul className="border-b">
              {items.map((fix) => (
                <FixItem
                  key={fix.id}
                  fix={fix}
                  finding={findings.find((f) => f.id === fix.findingId)}
                  done={done.has(fix.id)}
                  onToggle={() => setDone((current) => toggle(current, fix.id))}
                  open={open.has(fix.id)}
                  onOpen={() => setOpen((current) => toggle(current, fix.id))}
                  highlighted={focus?.id === fix.id}
                  onShowDiff={onShowDiff}
                  {...aiProps}
                />
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
