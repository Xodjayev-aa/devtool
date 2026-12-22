import { Check, ChevronRight, CircleCheck, Download, FlaskConical, GitPullRequest, ListChecks, MessageSquareText, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { downloadText } from '../lib/clipboard.js'
import CodeBlock from './CodeBlock.jsx'
import Markdown from './Markdown.jsx'
import { CopyButton, cx, EmptyState, Inline, Panel, SEVERITY_STYLES, Tabs } from './ui.jsx'

const GROUPS = [
  { id: 'blocker', label: 'Blockers', tone: 'text-rose-300' },
  { id: 'required', label: 'Required before merge', tone: 'text-orange-300' },
  { id: 'recommended', label: 'Recommended', tone: 'text-zinc-400' },
]

function FixItem({ fix, done, onToggle, open, onOpen, highlighted }) {
  const ref = useRef(null)
  useEffect(() => {
    if (highlighted) ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [highlighted])

  return (
    <li ref={ref} className={cx('rounded-lg border transition-colors duration-300', highlighted ? 'border-accent/50 bg-accent/8' : 'border-line', done && 'opacity-55')}>
      <div className="flex items-start gap-2 p-2">
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          aria-label={`Mark done: ${fix.title.replace(/`/g, '')}`}
          onClick={onToggle}
          className={cx('mt-px grid size-4 shrink-0 place-items-center rounded-[5px] border transition-all duration-150', done ? 'border-emerald-500 bg-emerald-500 text-black' : 'border-zinc-600 hover:border-zinc-300')}
        >
          {done && <Check className="size-3" strokeWidth={3.5} />}
        </button>
        <button type="button" onClick={onOpen} aria-expanded={open} className="flex min-w-0 flex-1 items-start gap-1.5 text-left">
          <span className="min-w-0 flex-1">
            <span className={cx('block text-[12px] leading-[17px] text-zinc-100', done && 'line-through decoration-zinc-500')}>
              <Inline text={fix.title} />
            </span>
            <span className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-zinc-500">
              <span className={cx('size-1.5 shrink-0 rounded-full', SEVERITY_STYLES[fix.severity].dot)} />
              <span className="truncate">
                {fix.file.split('/').pop()}:{fix.line}
              </span>
              {fix.consumers.some((c) => c.path !== fix.file) && (
                <span className="shrink-0 text-zinc-600">
                  · {fix.consumers.filter((c) => c.path !== fix.file).length} caller{fix.consumers.filter((c) => c.path !== fix.file).length === 1 ? '' : 's'}
                </span>
              )}
            </span>
          </span>
          <ChevronRight className={cx('mt-0.5 size-3.5 shrink-0 text-zinc-600 transition-transform duration-150', open && 'rotate-90')} />
        </button>
      </div>
      {open && (
        <div className="animate-fade space-y-2 border-t border-line px-2 py-2 pl-8">
          {fix.detail && (
            <p className="text-[11px] leading-4 text-zinc-400">
              <Inline text={fix.detail} />
            </p>
          )}
          {fix.consumers.length > 0 && (
            <ul className="space-y-0.5">
              {fix.consumers.map((c) => (
                <li key={c.path} className="truncate font-mono text-[10.5px] text-zinc-500" title={`${c.path}:${c.line}`}>
                  ↳ {c.path}:{c.line}
                </li>
              ))}
            </ul>
          )}
          {fix.code && <CodeBlock code={fix.code} language={fix.lang} maxHeight="max-h-56" />}
        </div>
      )}
    </li>
  )
}

function Checklist({ fixes, focusFix }) {
  const [done, setDone] = useState(() => new Set())
  const [open, setOpen] = useState(() => new Set(fixes.filter((f) => f.code).slice(0, 1).map((f) => f.id)))
  useEffect(() => {
    if (focusFix) setOpen((current) => new Set(current).add(focusFix.id))
  }, [focusFix])

  const toggle = (set, id) => {
    const next = new Set(set)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  }

  if (!fixes.length) {
    return (
      <EmptyState icon={CircleCheck} title="Nothing to fix">
        No required changes were derived from this diff.
      </EmptyState>
    )
  }
  return (
    <div className="space-y-3 p-2.5">
      <div>
        <div className="mb-1 flex items-center justify-between text-[10.5px] text-zinc-500">
          <span className="flex items-center gap-1">
            <Sparkles className="size-3 text-indigo-300" /> Generated from the findings
          </span>
          <span className="tabular-nums">
            {done.size}/{fixes.length} done
          </span>
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-white/6">
          <div className="h-full rounded-full bg-emerald-400 transition-[width] duration-300" style={{ width: `${(done.size / fixes.length) * 100}%` }} />
        </div>
      </div>
      {GROUPS.map((group) => {
        const items = fixes.filter((f) => f.priority === group.id)
        if (!items.length) return null
        return (
          <section key={group.id}>
            <h3 className={cx('mb-1.5 text-[10px] font-semibold tracking-wider uppercase', group.tone)}>
              {group.label} <span className="text-zinc-600">{items.length}</span>
            </h3>
            <ul className="space-y-1.5">
              {items.map((fix) => (
                <FixItem
                  key={fix.id}
                  fix={fix}
                  done={done.has(fix.id)}
                  onToggle={() => setDone((current) => toggle(current, fix.id))}
                  open={open.has(fix.id)}
                  onOpen={() => setOpen((current) => toggle(current, fix.id))}
                  highlighted={focusFix?.id === fix.id}
                />
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

function Segmented({ value, onChange, items }) {
  return (
    <div className="flex rounded-lg border border-line bg-[#0a0b0c] p-0.5">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={value === item.id}
          onClick={() => onChange(item.id)}
          className={cx('rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors', value === item.id ? 'bg-white/10 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300')}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}

function PrComment({ comment }) {
  const [mode, setMode] = useState('preview')
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-2.5 py-2">
        <Segmented value={mode} onChange={setMode} items={[{ id: 'preview', label: 'Preview' }, { id: 'markdown', label: 'Markdown' }]} />
        <CopyButton text={comment} label="Copy Markdown" variant="primary" className="ml-auto" />
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-2.5">
        {mode === 'preview' ? (
          <div className="rounded-lg border border-line">
            <div className="flex items-center gap-2 border-b border-line bg-white/3 px-2.5 py-1.5 text-[11px] text-zinc-500">
              <GitPullRequest className="size-3.5 text-emerald-400" />
              <span className="font-medium text-zinc-300">blastradius</span> commented on this pull request
            </div>
            <div className="p-3">
              <Markdown source={comment} />
            </div>
          </div>
        ) : (
          <pre className="rounded-lg border border-line bg-[#0a0b0c] p-2.5 font-mono text-[11px] leading-[17px] break-words whitespace-pre-wrap text-zinc-300" data-testid="pr-markdown">
            {comment}
          </pre>
        )}
      </div>
    </div>
  )
}

function Tests({ tests }) {
  const [framework, setFramework] = useState('vitest')
  const suite = tests[framework]
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-2.5 py-2">
        <Segmented value={framework} onChange={setFramework} items={[{ id: 'vitest', label: 'Vitest' }, { id: 'playwright', label: 'Playwright' }]} />
        <span className="ml-auto text-[10.5px] text-zinc-500">
          {suite.cases.length} test{suite.cases.length === 1 ? '' : 's'}
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-2.5">
        {suite.code ? (
          <CodeBlock
            key={framework}
            code={suite.code}
            language="ts"
            title={suite.path}
            maxHeight="max-h-none"
            actions={
              <button type="button" onClick={() => downloadText(suite.path.split('/').pop(), suite.code)} className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-zinc-400 transition-colors hover:bg-white/8 hover:text-zinc-100">
                <Download className="size-3.5" /> Save
              </button>
            }
          />
        ) : (
          <EmptyState icon={FlaskConical} title={`No ${framework === 'vitest' ? 'Vitest' : 'Playwright'} tests for this input`}>
            Tests are generated from routes, exports, schema operations and broken consumers. None of those changed here.
          </EmptyState>
        )}
      </div>
    </div>
  )
}

export default function RemediationPanel({ result, runId, tab, onTab, focusFix }) {
  const testCount = result.tests.vitest.cases.length + result.tests.playwright.cases.length
  return (
    <Panel className="flex h-[720px] shrink-0 flex-col overflow-hidden xl:h-auto xl:min-h-[480px] xl:flex-1" aria-label="Remediation">
      <div className="border-b border-line px-1.5 py-1.5">
        <Tabs
          value={tab}
          onChange={onTab}
          items={[
            { id: 'fixes', label: 'Fixes', icon: ListChecks, count: result.fixes.length },
            { id: 'comment', label: 'PR comment', icon: MessageSquareText },
            { id: 'tests', label: 'Tests', icon: FlaskConical, count: testCount },
          ]}
        />
      </div>
      {/* Panels stay mounted so checklist progress survives tab switches. */}
      <div className={cx('min-h-0 flex-1 overflow-auto', tab !== 'fixes' && 'hidden')}>
        <Checklist key={runId} fixes={result.fixes} focusFix={focusFix} />
      </div>
      {tab === 'comment' && <PrComment comment={result.comment} />}
      {tab === 'tests' && <Tests tests={result.tests} />}
    </Panel>
  )
}
