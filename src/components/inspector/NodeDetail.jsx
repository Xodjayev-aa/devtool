import { ArrowLeft, ArrowRight, FileDiff, Wrench } from 'lucide-react'
import { NODE_TYPES } from '../../lib/nodeTypes.js'
import { Badge, Button, CopyButton, cx, Inline, SectionLabel, SEVERITY_STYLES, SeverityDot } from '../ui.jsx'

const RISK_LABEL = { critical: 'Critical risk', high: 'High risk', medium: 'Medium risk', low: 'Low risk', info: 'No risk found' }

function Chips({ title, items, onSelect }) {
  if (!items.length) return null
  return (
    <div className="space-y-1.5">
      <SectionLabel>{title}</SectionLabel>
      <div className="flex flex-wrap gap-1">
        {items.map((item) => (
          <button key={item.id} type="button" onClick={() => onSelect(item.id)} title={item.path ?? item.label} className="flex h-[22px] max-w-full items-center gap-1.5 rounded-[5px] border px-1.5 font-mono text-[11px] text-zinc-400 hover:border-line-strong hover:text-zinc-100">
            <SeverityDot severity={item.severity} />
            <span className="truncate">{item.label}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

export default function NodeDetail({ node, graph, fixes, findings, openable, onBack, onSelectNode, onSelectFinding, onShowFix, onOpen }) {
  const { icon: Icon, label: typeLabel } = NODE_TYPES[node.type]
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const upstream = graph.edges.filter((e) => e.to === node.id).map((e) => byId.get(e.from))
  const downstream = graph.edges.filter((e) => e.from === node.id).map((e) => byId.get(e.to))
  const findingIds = new Set(node.reasons.map((r) => r.findingId).filter(Boolean))
  const related = fixes.filter((f) => findingIds.has(f.findingId)).slice(0, 4)

  return (
    <aside aria-label="Node details" className="flex h-full min-h-0 animate-fade flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b px-2">
        <Button variant="ghost" icon={ArrowLeft} onClick={onBack} aria-label="Close details">
          Findings
        </Button>
        {openable && (
          <Button icon={FileDiff} onClick={() => onOpen(node)} className="ml-auto">
            Open file
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-auto p-3">
        <header className="flex items-start gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-md border">
            <Icon className={cx('size-4', SEVERITY_STYLES[node.severity].text)} />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] text-zinc-500">{typeLabel}</p>
            <h3 className="font-mono text-[13px] leading-[18px] font-medium break-all">{node.label}</h3>
          </div>
        </header>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={node.severity}>{RISK_LABEL[node.severity]}</Badge>
          {node.broken && <Badge tone="critical">Breaks</Badge>}
          {node.removed && <Badge tone="high">Removed</Badge>}
          {node.type === 'file' && (
            <span className="font-mono text-[11px] text-zinc-500">
              <span className="text-emerald-400">+{node.additions}</span> <span className="text-rose-400">−{node.deletions}</span> · {node.status}
            </span>
          )}
        </div>

        <div className="space-y-1.5">
          <SectionLabel>{node.path ? 'File path' : 'Identifier'}</SectionLabel>
          <div className="flex items-start gap-1 rounded-md border py-1 pr-1 pl-2">
            <code className="min-w-0 flex-1 py-0.5 font-mono text-[11.5px] break-all text-zinc-300" data-testid="node-path">
              {node.path ? `${node.path}${node.line ? `:${node.line}` : ''}` : node.label}
            </code>
            <CopyButton text={node.path ?? node.label} label="" />
          </div>
        </div>

        <div className="space-y-1.5">
          <SectionLabel>{node.broken ? 'Why it breaks' : 'What changed'}</SectionLabel>
          {node.reasons.length ? (
            <ul className="space-y-1">
              {node.reasons.map((reason, i) => {
                const finding = findings.find((f) => f.id === reason.findingId)
                const Row = finding ? 'button' : 'div'
                return (
                  <li key={i}>
                    <Row {...(finding && { type: 'button', onClick: () => onSelectFinding(finding) })} className={cx('flex w-full gap-2 rounded-md py-1 text-left', finding && '-mx-1 px-1 hover:bg-hover')}>
                      <SeverityDot severity={reason.severity} className="mt-[6px]" />
                      <span className="min-w-0">
                        <span className="block text-[12px] leading-[18px] text-zinc-300">
                          <Inline text={reason.text} />
                        </span>
                        {reason.detail && (
                          <span className="block text-[11.5px] leading-4 text-zinc-500">
                            <Inline text={reason.detail} />
                          </span>
                        )}
                        <span className="block truncate font-mono text-[10.5px] text-zinc-600" title={`${reason.file}:${reason.line}`}>
                          {reason.file.split('/').pop()}:{reason.line}
                        </span>
                      </span>
                    </Row>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="text-[12px] text-zinc-500">No breaking behaviour detected here. It is on the path of the change.</p>
          )}
        </div>

        {related.length > 0 && (
          <div className="space-y-1.5">
            <SectionLabel>How to fix</SectionLabel>
            {related.map((fix) => (
              <button key={fix.id} type="button" onClick={() => onShowFix(fix.id)} className="flex w-full items-start gap-2 rounded-md border px-2 py-1.5 text-left text-[12px] leading-[17px] text-zinc-300 hover:border-line-strong hover:bg-hover">
                <Wrench className="mt-0.5 size-3 shrink-0 text-zinc-500" />
                <span className="min-w-0 flex-1">
                  <Inline text={fix.title} />
                </span>
                <ArrowRight className="mt-0.5 size-3 shrink-0 text-zinc-600" />
              </button>
            ))}
          </div>
        )}

        <Chips title="Fed by" items={upstream} onSelect={onSelectNode} />
        <Chips title="Flows to" items={downstream} onSelect={onSelectNode} />
      </div>
    </aside>
  )
}
