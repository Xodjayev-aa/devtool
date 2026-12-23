import { ChevronRight, CircleCheck, FileDiff, Waypoints } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { SEVERITIES } from '../../engine/severity.js'
import CodeBlock from '../code/CodeBlock.jsx'
import { Badge, Button, cx, EmptyState, Inline, SeverityDot } from '../ui.jsx'
import AiFix from './AiFix.jsx'

// The filter has to fit one line in a narrow pane.
const SHORT = { critical: 'crit', medium: 'med' }

export function Snippet({ before, after, context }) {
  if (!before && !after) return null
  // In a caller, `before` is the line as it stands today, not a removed one.
  if (context) return <div className="overflow-auto rounded-md border px-2 py-1 font-mono text-[11px] leading-[17px] whitespace-pre text-zinc-300">{before ?? after}</div>
  return (
    <div className="overflow-auto rounded-md border py-1 font-mono text-[11px] leading-[17px]">
      {before && (
        <div className="bg-rose-500/10 px-2 whitespace-pre text-rose-200">
          <span className="select-none">- </span>
          {before}
        </div>
      )}
      {after && after !== before && (
        <div className="bg-emerald-500/10 px-2 whitespace-pre text-emerald-200">
          <span className="select-none">+ </span>
          {after}
        </div>
      )}
    </div>
  )
}

function Finding({ finding, fix, expanded, onToggle, onShowDiff, onShowGraph, ai, settings, onOpenSettings }) {
  const ref = useRef(null)
  useEffect(() => {
    if (expanded) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [expanded])

  return (
    <li ref={ref} className={cx('border-b last:border-b-0', expanded && 'bg-raised')}>
      <button type="button" onClick={onToggle} aria-expanded={expanded} data-finding={finding.rule} className="flex w-full items-start gap-2 py-2 pr-3 pl-2 text-left transition-colors hover:bg-hover">
        <ChevronRight className={cx('mt-0.5 size-3.5 shrink-0 text-zinc-600 transition-transform', expanded && 'rotate-90')} />
        <SeverityDot severity={finding.severity} className="mt-[6px]" />
        <span className="min-w-0 flex-1">
          <span className="block text-[12.5px] leading-[18px] text-zinc-200">
            <Inline text={finding.title} />
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-500">
            <span className="min-w-0 truncate font-mono">
              {finding.file.split('/').pop()}:{finding.line}
            </span>
            {finding.breaking && <span className="shrink-0 text-rose-400">breaking</span>}
          </span>
        </span>
        <Badge tone={finding.severity}>{finding.severity}</Badge>
      </button>

      {expanded && (
        <div className="animate-fade space-y-2.5 pr-3 pb-3 pl-[31px]">
          <p className="text-[12px] leading-[18px] text-zinc-400">
            <Inline text={finding.detail} />
          </p>
          <p className="font-mono text-[11px] break-all text-zinc-500">
            {finding.file}:{finding.line}
          </p>
          <Snippet before={finding.before} after={finding.after} context={finding.side === 'context'} />
          <div className="flex flex-wrap gap-1.5">
            <Button icon={FileDiff} onClick={onShowDiff}>
              Show in diff
            </Button>
            <Button icon={Waypoints} onClick={onShowGraph}>
              Show on graph
            </Button>
          </div>
          {fix && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium tracking-[0.04em] text-zinc-500 uppercase">Suggested fix · rule-based</p>
              <p className="text-[12px] text-zinc-200">
                <Inline text={fix.title} />
              </p>
              {fix.code && <CodeBlock code={fix.code} language={fix.lang} maxHeight="max-h-56" />}
            </div>
          )}
          {finding.category !== 'hygiene' && <AiFix finding={finding} ai={ai} settings={settings} onOpenSettings={onOpenSettings} />}
        </div>
      )}
    </li>
  )
}

export default function Findings({ findings, fixes, selectedId, onSelect, onShowDiff, onShowGraph, ...aiProps }) {
  const [filter, setFilter] = useState('all')
  // A finding picked elsewhere (diff, graph, keyboard) must not hide behind the filter.
  useEffect(() => {
    const selected = findings.find((f) => f.id === selectedId)
    if (selected) setFilter((current) => (current === 'all' || current === selected.severity ? current : 'all'))
  }, [selectedId, findings])

  if (!findings.length) {
    return (
      <EmptyState icon={CircleCheck} title="No breaking changes detected">
        Nothing in the changed hunks matched a breaking pattern. That is not proof it is safe.
      </EmptyState>
    )
  }
  const shown = findings.filter((f) => filter === 'all' || f.severity === filter)
  return (
    <>
      <div className="flex flex-wrap gap-1 border-b px-2 py-2" role="group" aria-label="Filter by severity">
        {['all', ...SEVERITIES.filter((s) => findings.some((f) => f.severity === s))].map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setFilter(s)}
            aria-pressed={filter === s}
            aria-label={`${s}: ${s === 'all' ? findings.length : findings.filter((f) => f.severity === s).length}`}
            title={s === 'all' ? 'All findings' : `${s[0].toUpperCase()}${s.slice(1)} findings`}
            data-severity={s}
            className={cx('flex h-[22px] items-center gap-1 rounded-[5px] border px-1.5 text-[11.5px] capitalize transition-colors', filter === s ? 'border-line-strong bg-hover text-zinc-100' : 'border-line text-zinc-500 hover:text-zinc-200')}
          >
            {s !== 'all' && <SeverityDot severity={s} />}
            {SHORT[s] ?? s}
            <span className="text-zinc-500 tabular-nums">{s === 'all' ? findings.length : findings.filter((f) => f.severity === s).length}</span>
          </button>
        ))}
      </div>
      <ul>
        {shown.map((finding) => (
          <Finding
            key={finding.id}
            finding={finding}
            fix={fixes.find((f) => f.findingId === finding.id)}
            expanded={finding.id === selectedId}
            onToggle={() => onSelect(finding.id === selectedId ? null : finding)}
            onShowDiff={() => onShowDiff(finding)}
            onShowGraph={() => onShowGraph(finding)}
            {...aiProps}
          />
        ))}
      </ul>
    </>
  )
}
