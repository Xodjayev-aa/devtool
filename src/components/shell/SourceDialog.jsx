import { Upload } from 'lucide-react'
import { PRESETS } from '../../lib/presets.js'
import CodeEditor from '../code/CodeEditor.jsx'
import { Button, Dialog, Kbd, Segmented } from '../ui.jsx'
import { isMac } from './CommandBar.jsx'

const touchedPaths = (diff) => [...diff.matchAll(/^(?:\+\+\+|---) (?:[ab]\/)?(\S+)/gm)].map((m) => m[1])

/** A pasted diff that shares no file with a sample makes the sample's context irrelevant. */
export function isForeignContext(diff, context) {
  const preset = PRESETS.find((p) => p.context === context)
  if (!preset || !diff.trim() || diff === preset.diff) return false
  const own = new Set(touchedPaths(preset.diff))
  return !touchedPaths(diff).some((path) => path !== '/dev/null' && own.has(path))
}

/** Edit what is being analyzed: the diff itself and the optional files that call it. */
export default function SourceDialog({ open, tab, onTab, draft, onDraft, contextFiles, onAnalyze, onClose, onLoadFile }) {
  const isContext = tab === 'context'
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Input"
      className="h-[min(760px,88vh)] !w-[min(900px,calc(100vw-24px))]"
      footer={
        <>
          <Button icon={Upload} onClick={() => onLoadFile(tab)}>
            {isContext ? 'Add files' : 'Open file'}
          </Button>
          <Button variant="ghost" onClick={() => onDraft({ ...draft, [tab]: '' })} disabled={!draft[tab]}>
            Clear
          </Button>
          <span className="ml-auto hidden items-center gap-1 text-[11px] text-zinc-500 sm:flex">
            <Kbd>{isMac ? '⌘' : 'Ctrl'}</Kbd>
            <Kbd>↵</Kbd>
          </span>
          <Button variant="primary" onClick={onAnalyze} disabled={!draft.diff.trim()} className="ml-auto sm:ml-0">
            Analyze
          </Button>
        </>
      }
    >
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
        <Segmented
          label="Input kind"
          value={tab}
          onChange={onTab}
          items={[
            { id: 'diff', label: 'Diff or code' },
            { id: 'context', label: 'Repo context', count: contextFiles },
          ]}
        />
        <p className="min-w-0 flex-1 text-[11.5px] text-zinc-500">
          {isContext ? (
            <>
              Files that call the changed code, each starting with <code className="font-mono text-zinc-400">{'// === file: path ==='}</code>
            </>
          ) : (
            'git diff output, or JS/TS, SQL, Prisma or Python source.'
          )}
        </p>
      </div>
      {isForeignContext(draft.diff, draft.context) && (
        <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5 text-[12px] text-rose-300">
          <span className="min-w-0 flex-1">The repo context still belongs to a sample, not to this diff.</span>
          <Button onClick={() => onDraft({ ...draft, context: '' })}>Remove it</Button>
        </div>
      )}
      <div className="min-h-0 flex-1">
        <CodeEditor
          key={tab}
          mode={tab}
          value={draft[tab]}
          onChange={(value) => onDraft({ ...draft, [tab]: value })}
          ariaLabel={isContext ? 'Downstream repository files' : 'Git diff or code to analyze'}
          placeholder={isContext ? '// === file: apps/web/src/api.ts ===\nexport const getUser = (id) => fetch(`/api/users/${id}`)' : 'Paste `git diff main...HEAD` output here.'}
        />
      </div>
    </Dialog>
  )
}
