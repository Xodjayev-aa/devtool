import { ArrowRight, Wrench, X } from 'lucide-react'
import { NODE_TYPES } from '../lib/nodeTypes.js'
import { Badge, CopyButton, cx, Inline, SEVERITY_STYLES } from './ui.jsx'

const RISK_LABEL = { critical: 'Critical risk', high: 'High risk', medium: 'Medium risk', low: 'Low risk', info: 'No risk found' }

export default function NodeInspector({ node, graph, fixes, onClose, onSelect, onShowFix }) {
  const { icon: Icon, label: typeLabel } = NODE_TYPES[node.type]
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const upstream = graph.edges.filter((e) => e.to === node.id).map((e) => byId.get(e.from))
  const downstream = graph.edges.filter((e) => e.from === node.id).map((e) => byId.get(e.to))
  const findingIds = new Set(node.reasons.map((r) => r.findingId).filter(Boolean))
  const related = fixes.filter((f) => findingIds.has(f.findingId)).slice(0, 4)

  const Chips = ({ title, items }) =>
    items.length > 0 && (
      <div>
        <h4 className="mb-1 text-[10px] font-medium tracking-wider text-zinc-500 uppercase">{title}</h4>
        <div className="flex flex-wrap gap-1">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              className="flex max-w-full items-center gap-1 rounded-md border border-line px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-400 transition-colors hover:border-line-strong hover:text-zinc-100"
              title={item.path ?? item.label}
            >
              <span className={cx('size-1.5 shrink-0 rounded-full', SEVERITY_STYLES[item.severity].dot)} />
              <span className="truncate">{item.label}</span>
            </button>
          ))}
        </div>
      </div>
    )

  return (
    <aside className="flex h-full animate-rise flex-col overflow-hidden rounded-xl border border-line-strong bg-panel/95 shadow-2xl shadow-black/60 backdrop-blur" aria-label="Node details">
      <header className="flex items-start gap-2 border-b border-line p-3">
        <span className="grid size-7 shrink-0 place-items-center rounded-md border border-line bg-raised">
          <Icon className={cx('size-3.5', SEVERITY_STYLES[node.severity].text)} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-medium tracking-wider text-zinc-500 uppercase">{typeLabel}</p>
          <h3 className="font-mono text-[12.5px] leading-4 font-semibold break-all text-zinc-100">{node.label}</h3>
        </div>
        <button type="button" onClick={onClose} aria-label="Close details" className="rounded-md p-1 text-zinc-500 hover:bg-white/8 hover:text-zinc-200">
          <X className="size-3.5" />
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={node.severity}>{RISK_LABEL[node.severity]}</Badge>
          {node.broken && <Badge tone="critical">Breaks</Badge>}
          {node.removed && <Badge tone="high">Removed</Badge>}
          {node.type === 'file' && (
            <span className="font-mono text-[10.5px]">
              <span className="text-emerald-400">+{node.additions}</span> <span className="text-rose-400">−{node.deletions}</span>
              <span className="text-zinc-500"> · {node.status}</span>
            </span>
          )}
        </div>

        <div>
          <h4 className="mb-1 text-[10px] font-medium tracking-wider text-zinc-500 uppercase">{node.path ? 'File path' : 'Identifier'}</h4>
          <div className="flex items-start gap-1 rounded-md border border-line bg-[#0a0b0c] py-1 pr-1 pl-2">
            <code className="min-w-0 flex-1 py-0.5 font-mono text-[11px] break-all text-zinc-300" data-testid="node-path">
              {node.path ? `${node.path}${node.line ? `:${node.line}` : ''}` : node.label}
            </code>
            <CopyButton text={node.path ?? node.label} label="" />
          </div>
        </div>

        <div>
          <h4 className="mb-1.5 text-[10px] font-medium tracking-wider text-zinc-500 uppercase">{node.broken ? 'Why it breaks' : 'What changed'}</h4>
          {node.reasons.length ? (
            <ul className="space-y-2">
              {node.reasons.map((reason, i) => (
                <li key={i} className="flex gap-2">
                  <span className={cx('mt-[5px] size-1.5 shrink-0 rounded-full', SEVERITY_STYLES[reason.severity].dot)} />
                  <div className="min-w-0">
                    <p className="text-[11.5px] leading-[17px] text-zinc-300">
                      <Inline text={reason.text} />
                    </p>
                    {reason.detail && (
                      <p className="mt-0.5 text-[11px] leading-4 text-zinc-500">
                        <Inline text={reason.detail} />
                      </p>
                    )}
                    <p className="mt-0.5 truncate font-mono text-[10px] text-zinc-600" title={`${reason.file}:${reason.line}`}>
                      {reason.file.split('/').pop()}:{reason.line}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[11.5px] leading-[17px] text-zinc-500">No breaking behaviour detected here. It is on the path of the change.</p>
          )}
        </div>

        {related.length > 0 && (
          <div>
            <h4 className="mb-1 text-[10px] font-medium tracking-wider text-zinc-500 uppercase">How to fix</h4>
            <div className="space-y-1">
              {related.map((fix) => (
                <button key={fix.id} type="button" onClick={() => onShowFix(fix.id)} className="flex w-full items-start gap-1.5 rounded-md border border-line px-2 py-1.5 text-left text-[11px] leading-4 text-zinc-300 transition-colors hover:border-accent/40 hover:bg-accent/8">
                  <Wrench className="mt-0.5 size-3 shrink-0 text-indigo-300" />
                  <span className="min-w-0 flex-1">
                    <Inline text={fix.title} />
                  </span>
                  <ArrowRight className="mt-0.5 size-3 shrink-0 text-zinc-600" />
                </button>
              ))}
            </div>
          </div>
        )}

        <Chips title="Fed by" items={upstream} />
        <Chips title="Flows to" items={downstream} />
      </div>
    </aside>
  )
}
