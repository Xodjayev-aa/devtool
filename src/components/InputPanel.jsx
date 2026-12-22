import { Database, FileDiff, FolderTree, Lock, LoaderCircle, Play, Upload, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { PRESETS } from '../lib/presets.js'
import CodeEditor from './CodeEditor.jsx'
import { cx, Panel, Tabs } from './ui.jsx'

const PRESET_ICONS = { auth: Lock, schema: Database }
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

export default function InputPanel({ diff, context, onDiffChange, onContextChange, presetId, onPreset, onRun, onClear, stale, running, contextFiles, foreignContext }) {
  const [tab, setTab] = useState('diff')
  const fileInput = useRef(null)

  async function load(file) {
    if (!file) return
    const text = await file.text()
    if (tab === 'context') onContextChange(`${context.trimEnd()}${context.trim() ? '\n\n' : ''}// === file: ${file.name} ===\n${text}`)
    else onDiffChange(text)
  }

  return (
    <Panel className="flex h-[560px] shrink-0 flex-col overflow-hidden lg:h-[760px] xl:h-auto xl:min-h-[460px] xl:flex-1" aria-label="Change input">
      <div className="space-y-1.5 border-b border-line p-2.5">
        {PRESETS.map((preset) => {
          const Icon = PRESET_ICONS[preset.id]
          const active = presetId === preset.id
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                setTab('diff')
                onPreset(preset.id)
              }}
              aria-pressed={active}
              className={cx(
                'group flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-all duration-150 active:scale-[0.99]',
                active ? 'border-accent/40 bg-accent/10' : 'border-line hover:border-line-strong hover:bg-white/3',
              )}
            >
              <span className={cx('grid size-7 shrink-0 place-items-center rounded-md border transition-colors', active ? 'border-accent/40 bg-accent/15 text-indigo-300' : 'border-line bg-raised text-zinc-500 group-hover:text-zinc-300')}>
                <Icon className="size-3.5" />
              </span>
              <span className="min-w-0">
                <span className="block text-[12px] leading-4 font-medium text-zinc-100">{preset.label}</span>
                <span className="block truncate text-[11px] leading-4 text-zinc-500">{preset.description}</span>
              </span>
            </button>
          )
        })}
      </div>

      <div className="flex items-center gap-1 border-b border-line px-1.5 py-1">
        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { id: 'diff', label: 'Diff / code', icon: FileDiff },
            { id: 'context', label: 'Repo context', icon: FolderTree, count: contextFiles },
          ]}
        />
        <div className="ml-auto flex items-center">
          <input ref={fileInput} type="file" className="sr-only" tabIndex={-1} aria-hidden="true" accept=".diff,.patch,.txt,.js,.jsx,.ts,.tsx,.mjs,.cjs,.py,.sql,.prisma,.json" onChange={(e) => { load(e.target.files?.[0]); e.target.value = '' }} />
          <button type="button" onClick={() => fileInput.current.click()} className="rounded-md p-1.5 text-zinc-500 transition-colors hover:bg-white/6 hover:text-zinc-200" title="Upload a .diff, .patch or source file" aria-label="Upload file">
            <Upload className="size-3.5" />
          </button>
          <button type="button" onClick={onClear} className="rounded-md p-1.5 text-zinc-500 transition-colors hover:bg-white/6 hover:text-zinc-200" title="Clear diff and context" aria-label="Clear input">
            <X className="size-3.5" />
          </button>
        </div>
      </div>

      {tab === 'context' && (
        <p className="border-b border-line bg-white/2 px-3 py-1.5 text-[11px] leading-4 text-zinc-500">
          Optional. Files that consume the change, each starting with <code className="font-mono text-zinc-400">{'// === file: path ==='}</code>
        </p>
      )}
      {foreignContext && (
        <div className="flex items-center gap-2 border-b border-amber-500/20 bg-amber-500/8 px-3 py-1.5 text-[11px] leading-4 text-amber-200/90">
          <span className="min-w-0 flex-1">Repo context still belongs to a preset.</span>
          <button type="button" onClick={() => onContextChange('')} className="shrink-0 rounded px-1.5 py-0.5 font-medium text-amber-100 ring-1 ring-amber-500/30 ring-inset hover:bg-amber-500/15">
            Remove it
          </button>
        </div>
      )}

      <div className="min-h-0 flex-1">
        {tab === 'diff' ? (
          <CodeEditor key="diff" mode="diff" value={diff} onChange={onDiffChange} onDropFile={load} ariaLabel="Git diff or code to analyze" placeholder={'Paste `git diff main...HEAD` output,\nor JS/TS, SQL, Prisma or Python code.\n\nYou can also drop a .diff file here.'} />
        ) : (
          <CodeEditor key="context" mode="context" value={context} onChange={onContextChange} onDropFile={load} ariaLabel="Downstream repository files" placeholder={'// === file: apps/web/src/api.ts ===\nexport const getUser = (id) => fetch(`/api/users/${id}`)'} />
        )}
      </div>

      <div className="border-t border-line p-2.5">
        <button
          type="button"
          onClick={onRun}
          disabled={running || !diff.trim()}
          className={cx(
            'flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-[13px] font-semibold transition-all duration-150 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40',
            stale ? 'bg-accent text-white shadow-[0_0_0_3px_rgb(124_133_240/0.2)] hover:bg-indigo-400' : 'bg-zinc-100 text-zinc-900 hover:bg-white',
          )}
        >
          {running ? <LoaderCircle className="size-4 animate-spin" /> : <Play className="size-3.5 fill-current" />}
          Run Blast Analysis
          <kbd className="ml-1 rounded border border-black/15 px-1 font-sans text-[10px] font-medium opacity-60">{isMac ? '⌘' : 'Ctrl'} ↵</kbd>
        </button>
      </div>
    </Panel>
  )
}
