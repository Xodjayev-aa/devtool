import { ScanSearch } from 'lucide-react'
import { useState } from 'react'
import { cx, Panel, PanelHeader, Tabs } from './ui.jsx'

const KINDS = [
  { id: 'imports', label: 'Imports' },
  { id: 'functions', label: 'Functions' },
  { id: 'routes', label: 'Routes' },
  { id: 'env', label: 'Env' },
  { id: 'database', label: 'DB' },
]

const STATUS = {
  added: { mark: '+', className: 'text-emerald-400' },
  removed: { mark: '−', className: 'text-rose-400' },
  modified: { mark: '~', className: 'text-amber-300' },
  unchanged: { mark: '·', className: 'text-zinc-600' },
}

export default function SymbolInventory({ inventory }) {
  const [kind, setKind] = useState('routes')
  const items = inventory?.[kind] ?? []

  return (
    <Panel className="flex h-56 shrink-0 flex-col overflow-hidden" aria-label="Scanned symbols">
      <PanelHeader icon={ScanSearch} title="Parsed from the diff" />
      <div className="border-b border-line px-1.5 py-1">
        <Tabs value={kind} onChange={setKind} items={KINDS.map((k) => ({ ...k, count: inventory?.[k.id]?.length ?? 0 }))} className="flex-wrap" />
      </div>
      <ul className="min-h-0 flex-1 overflow-auto py-1">
        {items.map((item, i) => (
          <li key={`${item.file}:${item.name}:${i}`} className="flex items-center gap-2 px-3 py-[3px] font-mono text-[11px] hover:bg-white/3" title={`${item.status}: ${item.name} (${item.file}:${item.line})`}>
            <span className={cx('w-2 shrink-0 text-center font-semibold', STATUS[item.status].className)} aria-label={item.status}>
              {STATUS[item.status].mark}
            </span>
            <span className={cx('min-w-0 flex-1 truncate', item.status === 'removed' ? 'text-zinc-500 line-through decoration-rose-500/50' : 'text-zinc-300')}>{item.name}</span>
            <span className="shrink-0 text-[10px] text-zinc-600">
              {item.file.split('/').pop()}:{item.line}
            </span>
          </li>
        ))}
        {!items.length && <li className="px-3 py-4 text-center text-[11px] text-zinc-600">None found in the changed hunks.</li>}
      </ul>
    </Panel>
  )
}
