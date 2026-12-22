import { ChevronRight, CircleCheck, Gauge, Server, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { NODE_TYPES } from '../lib/nodeTypes.js'
import { Badge, cx, EmptyState, Inline, Panel, SEVERITY_STYLES, Tabs } from './ui.jsx'

const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info']

/** The graph node that best represents a finding. */
export function nodeForFinding(finding, graph) {
  const has = (id) => graph.nodes.some((n) => n.id === id)
  const { type, key, name, table } = finding.subject
  const candidates = [
    type === 'route' && `route:${key}`,
    type === 'env' && `env:${name}`,
    type === 'package' && `pkg:${name}`,
    type === 'table' && table && graph.nodes.find((n) => n.type === 'table' && n.reasons.some((r) => r.findingId === finding.id))?.id,
    `file:${finding.file}`,
    `consumer:${finding.file}`,
  ]
  return candidates.find((id) => id && has(id)) ?? null
}

function Snippet({ before, after }) {
  if (!before && !after) return null
  return (
    <div className="mt-1.5 overflow-auto rounded-md border border-line bg-[#0a0b0c] py-1 font-mono text-[10.5px] leading-4">
      {before && (
        <div className="bg-rose-500/8 px-2 whitespace-pre text-rose-200/85">
          <span className="select-none">− </span>
          {before}
        </div>
      )}
      {after && after !== before && (
        <div className="bg-emerald-500/8 px-2 whitespace-pre text-emerald-200/85">
          <span className="select-none">+ </span>
          {after}
        </div>
      )}
    </div>
  )
}

function Warnings({ findings, graph, onSelect }) {
  const [filter, setFilter] = useState('all')
  const [open, setOpen] = useState(null)
  const shown = findings.filter((f) => filter === 'all' || f.severity === filter)
  if (!findings.length) {
    return (
      <EmptyState icon={CircleCheck} title="No breaking changes detected">
        Nothing in the changed hunks matched a breaking pattern.
      </EmptyState>
    )
  }
  return (
    <>
      <div className="flex flex-wrap gap-1 px-3 pt-2.5">
        {['all', ...SEVERITIES.filter((s) => findings.some((f) => f.severity === s))].map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setFilter(s)}
            aria-pressed={filter === s}
            className={cx('flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10.5px] font-medium capitalize transition-colors', filter === s ? 'border-line-strong bg-white/8 text-zinc-100' : 'border-line text-zinc-500 hover:text-zinc-300')}
          >
            {s !== 'all' && <span className={cx('size-1.5 rounded-full', SEVERITY_STYLES[s].dot)} />}
            {s}
            <span className="text-zinc-500 tabular-nums">{s === 'all' ? findings.length : findings.filter((f) => f.severity === s).length}</span>
          </button>
        ))}
      </div>
      <ul className="divide-y divide-line px-1 py-1">
        {shown.map((f) => {
          const expanded = open === f.id
          return (
            <li key={f.id}>
              <button
                type="button"
                onClick={() => {
                  setOpen(expanded ? null : f.id)
                  if (!expanded) onSelect(nodeForFinding(f, graph))
                }}
                aria-expanded={expanded}
                className="flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left transition-colors hover:bg-white/3"
              >
                <ChevronRight className={cx('mt-0.5 size-3.5 shrink-0 text-zinc-600 transition-transform duration-150', expanded && 'rotate-90')} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[12px] leading-[18px] text-zinc-200">
                    <Inline text={f.title} />
                  </span>
                  <span className="block truncate font-mono text-[10.5px] text-zinc-500">
                    {f.file}:{f.line}
                  </span>
                </span>
                {f.breaking && <Badge tone="border-0 bg-white/5 text-zinc-400 ring-white/10">breaking</Badge>}
                <Badge tone={f.severity}>{f.severity}</Badge>
              </button>
              {expanded && (
                <div className="animate-fade pr-2 pb-2.5 pl-[30px]">
                  <p className="text-[11.5px] leading-[17px] text-zinc-400">
                    <Inline text={f.detail} />
                  </p>
                  <Snippet before={f.before} after={f.after} />
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </>
  )
}

function Downstream({ services, onSelect }) {
  if (!services.length) {
    return (
      <EmptyState icon={Server} title="No downstream consumers matched">
        Add the files that call this code under “Repo context” to trace the blast radius.
      </EmptyState>
    )
  }
  return (
    <div className="space-y-2 p-2.5">
      {services.map((service) => (
        <div key={service.name} className="overflow-hidden rounded-lg border border-line">
          <div className="flex items-center gap-2 bg-white/3 px-2.5 py-1.5">
            <span className={cx('size-1.5 rounded-full', SEVERITY_STYLES[service.severity].dot)} />
            <h3 className="font-mono text-[11.5px] font-medium text-zinc-200">{service.name}</h3>
            <span className="ml-auto">
              {service.broken ? <Badge tone="critical">{service.broken} broken</Badge> : <Badge tone="medium">review</Badge>}
            </span>
          </div>
          <ul className="divide-y divide-line">
            {service.consumers.map((consumer) => {
              const Icon = NODE_TYPES[consumer.kind].icon
              return (
                <li key={consumer.path}>
                  <button type="button" onClick={() => onSelect(`consumer:${consumer.path}`)} className="w-full px-2.5 py-2 text-left transition-colors hover:bg-white/3">
                    <span className="flex items-center gap-1.5">
                      <Icon className={cx('size-3.5 shrink-0', SEVERITY_STYLES[consumer.severity].text)} />
                      <span className="min-w-0 truncate font-mono text-[11px] text-zinc-300">{consumer.path}</span>
                    </span>
                    <ul className="mt-1 space-y-0.5 pl-5">
                      {consumer.reasons.map((r, i) => (
                        <li key={i} className={cx('flex gap-1.5 text-[11px] leading-4', r.broken ? 'text-zinc-300' : 'text-zinc-500')}>
                          <span className="shrink-0 font-mono text-[10px] text-zinc-600">L{r.line}</span>
                          <span className="min-w-0">
                            <Inline text={r.text} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </div>
  )
}

function ScoreBreakdown({ score }) {
  if (!score.factors.length) {
    return (
      <EmptyState icon={Gauge} title="Score is 0">
        No risk factors apply to this change.
      </EmptyState>
    )
  }
  return (
    <div className="p-3">
      <ul className="space-y-2.5">
        {score.factors.map((factor, i) => (
          <li key={`${factor.id}-${i}`}>
            <div className="flex items-baseline gap-2 text-[11.5px]">
              <span className="text-zinc-300">{factor.label}</span>
              <span className="min-w-0 truncate text-[10.5px] text-zinc-600" title={factor.detail}>
                {factor.detail}
              </span>
              <span className={cx('ml-auto shrink-0 font-mono tabular-nums', factor.points < 0 ? 'text-emerald-300' : 'text-zinc-200')}>
                {factor.points > 0 ? '+' : ''}
                {factor.points}
              </span>
            </div>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/6">
              <div className={cx('h-full rounded-full transition-[width] duration-500', factor.points < 0 ? 'bg-emerald-400' : 'bg-accent')} style={{ width: `${Math.min(100, (Math.abs(factor.points) / factor.cap) * 100)}%` }} />
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-3 border-t border-line pt-2 text-[10.5px] leading-4 text-zinc-600">
        Each factor is capped (bar = share of its cap) and the total is clamped to 0–100. Static heuristics: they read the diff and the repo context, not your runtime.
      </p>
    </div>
  )
}

export default function ImpactPanel({ result, tab, onTab, onSelect }) {
  const risks = result.findings.filter((f) => f.category !== 'hygiene')
  return (
    <Panel className="flex min-h-64 shrink-0 flex-col" aria-label="Impact details">
      <div className="border-b border-line px-1.5 py-1.5">
        <Tabs
          value={tab}
          onChange={onTab}
          items={[
            { id: 'warnings', label: 'Warnings', icon: TriangleAlert, count: risks.length },
            { id: 'downstream', label: 'Downstream services', icon: Server, count: result.services.length },
            { id: 'score', label: 'Risk factors', icon: Gauge },
          ]}
        />
      </div>
      {tab === 'warnings' && <Warnings findings={risks} graph={result.graph} onSelect={onSelect} />}
      {tab === 'downstream' && <Downstream services={result.services} onSelect={onSelect} />}
      {tab === 'score' && <ScoreBreakdown score={result.score} />}
    </Panel>
  )
}
