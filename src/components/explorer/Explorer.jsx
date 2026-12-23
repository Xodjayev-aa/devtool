import { ChevronDown, ChevronRight, FileCode2, FolderTree, Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { isGeneratedFile } from '../../engine/diff.js'
import { maxSeverity, SEVERITY_RANK } from '../../engine/severity.js'
import { buildTree } from '../../lib/fileTree.js'
import { cx, EmptyState, SectionLabel, Segmented, SeverityDot, STATUS_STYLES } from '../ui.jsx'

const SYMBOL_GROUPS = [
  { id: 'routes', label: 'API routes' },
  { id: 'functions', label: 'Functions' },
  { id: 'database', label: 'Database queries' },
  { id: 'chains', label: 'Import chains' },
  { id: 'imports', label: 'Imports' },
  { id: 'env', label: 'Env variables' },
]

const MARKS = {
  added: { mark: '+', className: 'text-emerald-400' },
  removed: { mark: '−', className: 'text-rose-400' },
  modified: { mark: '~', className: 'text-zinc-200' },
  unchanged: { mark: '·', className: 'text-zinc-600' },
}

const basename = (path) => path.slice(path.lastIndexOf('/') + 1)

/** Up and down arrows walk the rows, like a tree view. */
function onArrowKeys(event) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const rows = [...event.currentTarget.querySelectorAll('[data-nav]')]
  const at = rows.indexOf(document.activeElement)
  if (at < 0) return
  event.preventDefault()
  rows[Math.min(rows.length - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1)))].focus()
}

function Row({ depth = 0, selected, className, children, ...props }) {
  return (
    <button
      type="button"
      data-nav
      aria-current={selected || undefined}
      className={cx('flex h-[26px] w-full min-w-0 items-center gap-1.5 pr-2.5 text-left text-[12px] transition-colors', selected ? 'bg-hover text-zinc-100' : 'text-zinc-400 hover:bg-raised hover:text-zinc-200', className)}
      style={{ paddingLeft: 10 + depth * 12 }}
      {...props}
    >
      {children}
    </button>
  )
}

function FileRow({ node, depth, info, selected, onOpen }) {
  const status = STATUS_STYLES[node.file.status] ?? STATUS_STYLES.modified
  return (
    <Row depth={depth} selected={selected} onClick={() => onOpen(node.path)} title={node.file.status === 'renamed' ? `${node.file.oldPath} → ${node.path}` : node.path} data-file={node.path}>
      <span className={cx('w-3 shrink-0 text-center font-mono text-[10.5px] font-semibold', status.className)} aria-label={node.file.status}>
        {status.letter}
      </span>
      <span className={cx('min-w-0 flex-1 truncate font-mono', node.file.status === 'deleted' && 'line-through decoration-zinc-600', info.generated && 'text-zinc-600')}>{node.name}</span>
      {info.generated && <span className="shrink-0 text-[10px] text-zinc-600">generated</span>}
      {info.count > 0 && (
        <span className="flex shrink-0 items-center gap-1 text-[10.5px] text-zinc-500 tabular-nums" title={`${info.count} finding${info.count === 1 ? '' : 's'}, ${info.severity}`}>
          <SeverityDot severity={info.severity} />
          {info.count}
        </span>
      )}
      <span className="w-[58px] shrink-0 text-right font-mono text-[10px] tabular-nums">
        {node.file.additions > 0 && <span className="text-emerald-500/80">+{node.file.additions}</span>} {node.file.deletions > 0 && <span className="text-rose-500/80">−{node.file.deletions}</span>}
      </span>
    </Row>
  )
}

function Tree({ nodes, depth, collapsed, onToggle, info, selectedPath, onOpen }) {
  return nodes.map((node) => {
    if (node.type === 'file') return <FileRow key={node.path} node={node} depth={depth} info={info.get(node.path)} selected={node.path === selectedPath} onOpen={onOpen} />
    const open = !collapsed.has(node.path)
    const inside = [...info].filter(([path]) => path.startsWith(`${node.path}/`)).map(([, value]) => value)
    const worst = maxSeverity(inside.map((v) => v.severity))
    return (
      <div key={node.path}>
        <Row depth={depth} onClick={() => onToggle(node.path)} aria-expanded={open}>
          {open ? <ChevronDown className="size-3 shrink-0 text-zinc-600" /> : <ChevronRight className="size-3 shrink-0 text-zinc-600" />}
          <span className="min-w-0 flex-1 truncate font-mono">{node.name}</span>
          {!open && worst !== 'info' && <SeverityDot severity={worst} />}
        </Row>
        {open && <Tree nodes={node.children} depth={depth + 1} collapsed={collapsed} onToggle={onToggle} info={info} selectedPath={selectedPath} onOpen={onOpen} />}
      </div>
    )
  })
}

function Group({ label, count, open, onToggle, children }) {
  return (
    <section className="border-b">
      <button type="button" data-nav onClick={onToggle} aria-expanded={open} className="flex h-7 w-full items-center gap-1.5 px-2.5 text-left hover:bg-raised">
        {open ? <ChevronDown className="size-3 text-zinc-600" /> : <ChevronRight className="size-3 text-zinc-600" />}
        <SectionLabel className="flex-1">{label}</SectionLabel>
        <span className="text-[11px] text-zinc-500 tabular-nums">{count}</span>
      </button>
      {open && <div className="pb-1">{children}</div>}
    </section>
  )
}

function Symbols({ result, query, onOpenSymbol, onOpenPath }) {
  const [closed, setClosed] = useState(() => new Set(['imports']))
  const matches = (text) => text.toLowerCase().includes(query)
  const toggle = (id) => setClosed((set) => new Set(set.has(id) ? [...set].filter((x) => x !== id) : [...set, id]))

  return SYMBOL_GROUPS.map((group) => {
    if (group.id === 'chains') {
      const chains = result.chains.filter((c) => c.files.some((f) => matches(f.path)))
      return (
        <Group key={group.id} label={group.label} count={chains.length} open={!closed.has(group.id)} onToggle={() => toggle(group.id)}>
          {chains.map((chain) => (
            <ol key={chain.files.map((f) => f.path).join('>')} aria-label="Import chain, each file imported by the next" className="flex flex-wrap items-center gap-x-1 gap-y-0.5 px-2.5 py-1 font-mono text-[11px]">
              {chain.files.map((file, i) => (
                <li key={file.path} className="flex min-w-0 items-center gap-1">
                  {i > 0 && (
                    <span className="text-zinc-600" title="imported by">
                      →
                    </span>
                  )}
                  <button type="button" onClick={() => onOpenPath(file.path)} title={file.path} className={cx('truncate rounded-[4px] px-0.5 hover:bg-hover', i === 0 ? (SEVERITY_RANK[chain.severity] >= SEVERITY_RANK.high ? 'text-rose-300' : 'text-zinc-200') : file.changed ? 'text-zinc-300' : 'text-zinc-500')}>
                    {basename(file.path)}
                  </button>
                </li>
              ))}
            </ol>
          ))}
          {!chains.length && <p className="px-7 py-1 text-[11.5px] text-zinc-600">No imports link these files.</p>}
        </Group>
      )
    }
    const items = result.inventory[group.id].filter((item) => matches(`${item.name} ${item.file}`))
    return (
      <Group key={group.id} label={group.label} count={items.length} open={!closed.has(group.id)} onToggle={() => toggle(group.id)}>
        {items.map((item, i) => (
          <Row key={`${item.file}:${item.name}:${i}`} onClick={() => onOpenSymbol(item)} title={`${item.status}: ${item.name} (${item.file}:${item.line})`} data-symbol={group.id}>
            <span className={cx('w-3 shrink-0 text-center font-mono font-semibold', MARKS[item.status].className)} aria-label={item.status}>
              {MARKS[item.status].mark}
            </span>
            <span className={cx('min-w-0 flex-1 truncate font-mono text-[11.5px]', item.status === 'removed' && 'text-zinc-500 line-through decoration-rose-500/60')}>{item.name}</span>
            <span className="max-w-[40%] shrink-0 truncate font-mono text-[10px] text-zinc-600">
              {basename(item.file)}:{item.line}
            </span>
          </Row>
        ))}
        {!items.length && <p className="px-7 py-1 text-[11.5px] text-zinc-600">None found in the changed hunks.</p>}
      </Group>
    )
  })
}

export default function Explorer({ run, selectedPath, onOpenFile, onOpenSymbol, onOpenConsumer }) {
  const [view, setView] = useState('files')
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState(() => new Set())

  useEffect(() => {
    setQuery('')
    setCollapsed(new Set())
  }, [run?.id])

  const needle = query.trim().toLowerCase()
  const info = useMemo(() => {
    if (!run) return new Map()
    return new Map(
      run.files.map((file) => {
        const own = run.result.findings.filter((f) => f.file === file.path && f.category !== 'hygiene')
        return [file.path, { count: own.length, severity: maxSeverity(own.map((f) => f.severity)), generated: isGeneratedFile(file) }]
      }),
    )
  }, [run])
  const tree = useMemo(() => buildTree(run?.files.filter((f) => f.path.toLowerCase().includes(needle)) ?? []), [run, needle])

  if (!run) {
    return (
      <EmptyState icon={FolderTree} title="No files yet">
        Changed files and the symbols found in them show up here.
      </EmptyState>
    )
  }

  const { result, files, skipped } = run
  const callers = result.consumers.filter((c) => c.path.toLowerCase().includes(needle) && !files.some((f) => f.path === c.path))
  const unread = skipped.filter((f) => f.path.toLowerCase().includes(needle))

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b px-2">
        <Segmented label="Explorer view" value={view} onChange={setView} items={[{ id: 'files', label: 'Files', count: files.length }, { id: 'symbols', label: 'Symbols' }]} />
      </div>
      <label className="flex h-8 shrink-0 items-center gap-2 border-b px-2.5 text-zinc-600 focus-within:text-zinc-400">
        <Search className="size-3.5 shrink-0" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={view === 'files' ? 'Filter files' : 'Filter symbols'}
          aria-label={view === 'files' ? 'Filter files' : 'Filter symbols'}
          className="min-w-0 flex-1 bg-transparent text-[12px] text-zinc-200 outline-none placeholder:text-zinc-600"
        />
      </label>
      <div className="min-h-0 flex-1 overflow-auto" onKeyDown={onArrowKeys}>
        {view === 'files' ? (
          <>
            <div className="py-1">
              <Tree nodes={tree} depth={0} collapsed={collapsed} info={info} selectedPath={selectedPath} onOpen={onOpenFile} onToggle={(path) => setCollapsed((set) => new Set(set.has(path) ? [...set].filter((x) => x !== path) : [...set, path]))} />
              {!tree.length && <p className="px-3 py-3 text-[11.5px] text-zinc-600">No changed file matches.</p>}
            </div>
            {callers.length > 0 && (
              <section className="border-t py-1">
                <SectionLabel className="px-2.5 py-1">Affected callers</SectionLabel>
                {callers.map((consumer) => (
                  <Row key={consumer.path} selected={consumer.path === selectedPath} onClick={() => onOpenConsumer(consumer)} title={consumer.path} data-consumer={consumer.path}>
                    <FileCode2 className="size-3 shrink-0 text-zinc-600" />
                    <span className="min-w-0 flex-1 truncate font-mono">{consumer.path}</span>
                    <SeverityDot severity={consumer.severity} />
                  </Row>
                ))}
              </section>
            )}
            {unread.length > 0 && (
              <section className="border-t py-1">
                <SectionLabel className="px-2.5 py-1">Not analyzed</SectionLabel>
                {unread.map((file) => (
                  <Row key={file.path} selected={file.path === selectedPath} onClick={() => onOpenFile(file.path)} title={`${file.path} (${file.reason})`}>
                    <span className="min-w-0 flex-1 truncate font-mono text-zinc-600">{file.path}</span>
                    <span className="shrink-0 text-[10px] text-zinc-600">{file.reason}</span>
                  </Row>
                ))}
              </section>
            )}
          </>
        ) : (
          <Symbols result={result} query={needle} onOpenSymbol={onOpenSymbol} onOpenPath={onOpenFile} />
        )}
      </div>
    </div>
  )
}
