import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, FileDiff, FileWarning } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { SEVERITY_RANK } from '../../engine/severity.js'
import { anchorKey, diffRows, placeAnnotations, rowAnchors } from '../../lib/diffModel.js'
import { languageFor, tokensForHunks } from '../../lib/highlight.js'
import Tokens from '../code/Tokens.jsx'
import { Badge, Button, cx, EmptyState, IconButton, Inline, Segmented, SeverityDot, STATUS_STYLES } from '../ui.jsx'

/** Rows drawn at once; the rest are one click away. */
const PAGE = 1200

const LINE_BG = { '+': 'bg-emerald-500/[0.09]', '-': 'bg-rose-500/[0.09]', ' ': '' }
const GUTTER_BG = { '+': 'bg-emerald-500/[0.14] text-emerald-300/80', '-': 'bg-rose-500/[0.14] text-rose-300/80', ' ': 'text-zinc-600' }
const MARK = { '+': 'bg-emerald-500/25', '-': 'bg-rose-500/25' }

function Gutter({ number, type = ' ', risk }) {
  return <span className={cx('border-l-2 pr-2 text-right tabular-nums select-none', risk ? 'border-l-rose-500' : 'border-l-transparent', GUTTER_BG[type])}>{number}</span>
}

function Code({ line, tokens, mark, className }) {
  return (
    <span className={cx('min-w-0 pr-3 pl-2 [overflow-wrap:anywhere] whitespace-pre-wrap', LINE_BG[line.type], className)}>
      <Tokens tokens={tokens.get(line)} text={line.text} mark={mark} markClass={MARK[line.type]} />
    </span>
  )
}

function Annotation({ annotation, selected, onSelect }) {
  return (
    <div role="note" data-annotation={annotation.id} className={cx('rounded-md border bg-canvas p-2.5 font-sans', selected ? 'border-zinc-300' : SEVERITY_RANK[annotation.severity] >= SEVERITY_RANK.high ? 'border-rose-500/35' : 'border-line-strong')}>
      <div className="flex items-start gap-2">
        <SeverityDot severity={annotation.severity} className="mt-[5px]" />
        <p className="min-w-0 flex-1 text-[12.5px] leading-[18px] font-medium text-zinc-100">
          <Inline text={annotation.title} />
        </p>
        <Badge tone={annotation.severity}>{annotation.severity}</Badge>
      </div>
      {annotation.detail && (
        <p className="mt-1 pl-[15px] text-[12px] leading-[17px] text-zinc-400">
          <Inline text={annotation.detail} />
        </p>
      )}
      {annotation.findingId && (
        <Button onClick={() => onSelect(annotation.findingId)} className="mt-2 ml-[15px] !h-6">
          {selected ? 'Shown in inspector' : 'Inspect and fix'}
        </Button>
      )}
    </div>
  )
}

function Row({ row, mode, tokens, risk }) {
  if (row.kind === 'hunk') {
    return (
      <div className="flex gap-3 border-y bg-raised px-3 py-1 text-zinc-500 select-none first:border-t-0">
        <span className="shrink-0">
          @@ -{row.hunk.oldStart} +{row.hunk.newStart} @@
        </span>
        <span className="min-w-0 truncate">{row.hunk.header}</span>
      </div>
    )
  }
  const anchors = rowAnchors(row).join(' ')
  if (mode === 'plain') {
    const line = row.line
    return (
      <div data-anchor={anchors} className="grid grid-cols-[52px_minmax(0,1fr)]">
        <Gutter number={line.newNo ?? line.oldNo} risk={risk} />
        <Code line={{ ...line, type: ' ' }} tokens={{ get: () => tokens.get(line) }} />
      </div>
    )
  }
  if (mode === 'unified') {
    const { line, mark } = row
    return (
      <div data-anchor={anchors} className="grid grid-cols-[48px_48px_18px_minmax(0,1fr)]">
        <Gutter number={line.oldNo} type={line.type} risk={risk} />
        <Gutter number={line.newNo} type={line.type} />
        <span className={cx('text-center select-none', LINE_BG[line.type], line.type === '+' ? 'text-emerald-400' : 'text-rose-400')}>{line.type === ' ' ? '' : line.type === '-' ? '−' : '+'}</span>
        <Code line={line} tokens={tokens} mark={mark} className="!pl-0" />
      </div>
    )
  }
  const { left, right } = row
  const empty = (
    <>
      <span className="bg-raised" />
      <span className="bg-raised" />
    </>
  )
  return (
    <div data-anchor={anchors} className="grid grid-cols-[48px_minmax(0,1fr)_1px_48px_minmax(0,1fr)]">
      {left ? (
        <>
          <Gutter number={left.oldNo} type={left.type} risk={risk?.has('old')} />
          <Code line={left} tokens={tokens} mark={row.leftMark} />
        </>
      ) : (
        empty
      )}
      <span className="bg-line" />
      {right ? (
        <>
          <Gutter number={right.newNo} type={right.type} risk={risk?.has('new')} />
          <Code line={right} tokens={tokens} mark={row.rightMark} />
        </>
      ) : (
        empty
      )}
    </div>
  )
}

export default function DiffViewer({ file, annotations, mode: preferred, onMode, selectedFindingId, focus, onSelectFinding, position, onStepFile, skippedReason }) {
  const mode = file && (file.status === 'snippet' || file.status === 'context') ? 'plain' : preferred
  const rows = useMemo(() => (file ? diffRows(file, mode === 'split' ? 'split' : 'unified') : []), [file, mode])
  const tokens = useMemo(() => (file ? tokensForHunks(file.hunks, languageFor(file.path)) : new Map()), [file])
  const { byAnchor, notes } = useMemo(() => placeAnnotations(rows, annotations), [rows, annotations])
  const [limit, setLimit] = useState(PAGE)
  const [cursor, setCursor] = useState(-1)
  const scroller = useRef(null)

  const riskRows = useMemo(() => rows.flatMap((row, i) => (rowAnchors(row).some((key) => byAnchor.has(key)) ? [i] : [])), [rows, byAnchor])
  const focusIndex = useMemo(() => (focus?.anchor ? rows.findIndex((row) => rowAnchors(row).includes(focus.anchor)) : -1), [rows, focus])

  useEffect(() => {
    setLimit(PAGE)
    setCursor(-1)
    scroller.current?.scrollTo(0, 0)
  }, [file?.path])

  const shownLimit = Math.max(limit, focusIndex >= 0 ? focusIndex + 100 : 0)

  const reveal = (anchor) => {
    const element = scroller.current?.querySelector(`[data-anchor~="${anchor}"]`)
    if (!element) return
    element.scrollIntoView({ block: 'center' })
    element.classList.remove('flash')
    void element.offsetWidth
    element.classList.add('flash')
  }

  useEffect(() => {
    if (focusIndex >= 0) reveal(focus.anchor)
  }, [focus?.nonce, focusIndex, file?.path])

  const step = (direction) => {
    if (!riskRows.length) return
    const next = (cursor + direction + riskRows.length) % riskRows.length
    setCursor(next)
    const index = riskRows[next]
    setLimit((current) => Math.max(current, index + 100))
    // Wait for the row to exist if it was beyond the current page.
    requestAnimationFrame(() => reveal(rowAnchors(rows[index]).find((key) => byAnchor.has(key))))
  }

  if (!file) {
    return (
      <EmptyState icon={skippedReason ? FileWarning : FileDiff} title={skippedReason ? 'Nothing to show for this file' : 'No file selected'}>
        {skippedReason === 'binary' ? 'It is a binary file, so there is no text to compare or analyze.' : skippedReason ? 'Only its mode or metadata changed.' : 'Pick a file in the explorer.'}
      </EmptyState>
    )
  }

  const status = STATUS_STYLES[file.status] ?? STATUS_STYLES.modified
  const total = annotations.length
  const noun = file.status === 'context' ? 'note' : 'risk'

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1">
        <div className="flex min-w-0 flex-[1_1_13rem] items-center gap-2">
          <span className={cx('font-mono text-[11px] font-semibold', status.className)} title={file.status}>
            {status.letter}
          </span>
          <h2 className="min-w-0 truncate font-mono text-[12px] text-zinc-200" title={file.path} data-testid="diff-path">
            {file.status === 'renamed' && file.oldPath !== file.path && <span className="text-zinc-500">{file.oldPath} → </span>}
            {file.path}
          </h2>
          {file.status !== 'context' && (
            <span className="shrink-0 font-mono text-[11px]">
              <span className="text-emerald-400">+{file.additions}</span> <span className="text-rose-400">−{file.deletions}</span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {total > 0 && (
            <div className="flex items-center gap-0.5">
              <span className="mr-1 text-[11.5px] whitespace-nowrap text-rose-300">
                {total} {noun}
                {total === 1 ? '' : 's'}
              </span>
              <IconButton label={`Previous ${noun} in this file`} icon={ArrowUp} onClick={() => step(-1)} disabled={!riskRows.length} />
              <IconButton label={`Next ${noun} in this file`} icon={ArrowDown} onClick={() => step(1)} disabled={!riskRows.length} />
            </div>
          )}
          {mode !== 'plain' && onMode && <Segmented label="Diff layout" value={mode} onChange={onMode} items={[{ id: 'split', label: 'Split' }, { id: 'unified', label: 'Unified' }]} />}
          {position && (
            <div className="flex items-center">
              <IconButton label="Previous file" icon={ChevronLeft} onClick={() => onStepFile(-1)} disabled={position.total < 2} />
              <span className="text-[11px] whitespace-nowrap text-zinc-500 tabular-nums">
                {position.index + 1} / {position.total}
              </span>
              <IconButton label="Next file" icon={ChevronRight} onClick={() => onStepFile(1)} disabled={position.total < 2} />
            </div>
          )}
        </div>
      </div>

      <div ref={scroller} className="min-h-0 flex-1 overflow-auto font-mono text-[12px] leading-[19px] text-zinc-300" data-testid="diff-body" tabIndex={0} aria-label={`Changes in ${file.path}`}>
        {file.parts > 1 && <p className="border-b px-3 py-1.5 font-sans text-[11.5px] text-zinc-400">This file appears in {file.parts} commits of the patch. Hunks are shown in commit order, so line numbers restart.</p>}
        {notes.length > 0 && (
          <section aria-label="About this file" className="space-y-1.5 border-b p-2.5">
            {notes.map((annotation) => (
              <Annotation key={annotation.id} annotation={annotation} selected={annotation.findingId === selectedFindingId} onSelect={onSelectFinding} />
            ))}
          </section>
        )}
        {!rows.length && <EmptyState icon={FileDiff} title={file.status === 'renamed' ? 'Renamed without content changes' : 'No textual changes'} />}
        {rows.slice(0, shownLimit).map((row) => {
          const keys = rowAnchors(row)
          const found = keys.flatMap((key) => byAnchor.get(key) ?? [])
          const risk = found.length ? (mode === 'split' ? new Set(found.map((a) => (a.side === 'old' ? 'old' : 'new'))) : true) : undefined
          return (
            <div key={row.key}>
              <Row row={row} mode={mode} tokens={tokens} risk={risk} />
              {found.map((annotation) => (
                <div key={annotation.id} className={cx(mode === 'split' && 'grid grid-cols-2')}>
                  <div className={cx('min-w-0 py-1.5 pr-2.5 pl-[50px]', mode === 'split' && annotation.side !== 'old' && 'col-start-2')}>
                    <Annotation annotation={annotation} selected={annotation.findingId === selectedFindingId} onSelect={onSelectFinding} />
                  </div>
                </div>
              ))}
            </div>
          )
        })}
        {rows.length > shownLimit && (
          <div className="border-t p-2 text-center font-sans">
            <Button onClick={() => setLimit(shownLimit + PAGE)}>
              Show {Math.min(PAGE, rows.length - shownLimit).toLocaleString()} more rows ({(rows.length - shownLimit).toLocaleString()} hidden)
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

/** The annotations a file should show: its findings, or for context files the reasons callers break. */
export function annotationsFor(file, result) {
  if (!file) return []
  if (file.status === 'context') {
    const own = result.findings.filter((f) => f.file === file.path && f.side === 'context').map((f) => ({ ...f, findingId: f.id, side: 'new' }))
    const consumer = result.consumers.find((c) => c.path === file.path)
    const fromConsumer = (consumer?.reasons ?? [])
      // A finding located in this file already says why the line is listed.
      .filter((r) => !own.some((f) => f.id === r.findingId && f.line === r.line))
      .map((r, i) => ({ id: `use-${i}`, side: 'new', line: r.line, severity: r.severity, title: r.text, findingId: r.findingId }))
    return [...own, ...fromConsumer]
  }
  return result.findings
    .filter((f) => f.file === file.path && f.category !== 'hygiene' && f.side !== 'context')
    .map((f) => ({ id: f.id, findingId: f.id, side: f.side, line: f.line, severity: f.severity, title: f.title, detail: f.detail }))
}

export const focusAnchor = (finding) => anchorKey(finding.side === 'context' ? 'new' : finding.side, finding.line)
