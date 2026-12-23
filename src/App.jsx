import { ClipboardPaste, Columns2, Copy, Download, FileDiff, FileText, History, House, Keyboard, ListChecks, PanelLeft, PanelRight, RefreshCw, Rows2, Sparkles, TriangleAlert, Upload, Waypoints, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Canvas from './components/canvas/Canvas.jsx'
import DiffViewer, { annotationsFor, focusAnchor } from './components/diff/DiffViewer.jsx'
import Explorer from './components/explorer/Explorer.jsx'
import Inspector from './components/inspector/Inspector.jsx'
import AiSettings from './components/shell/AiSettings.jsx'
import CommandBar from './components/shell/CommandBar.jsx'
import Shortcuts from './components/shell/Shortcuts.jsx'
import SourceDialog from './components/shell/SourceDialog.jsx'
import Splitter from './components/shell/Splitter.jsx'
import StatusBar from './components/shell/StatusBar.jsx'
import Welcome from './components/shell/Welcome.jsx'
import { Button, cx, EmptyState, IconButton, Segmented } from './components/ui.jsx'
import { splitBundle } from './engine/diff.js'
import { loadAiSettings, saveAiSettings } from './lib/ai.js'
import { cancelAnalysis, runAnalysis } from './lib/analyzeClient.js'
import { copyText, downloadText } from './lib/clipboard.js'
import { anchorKey, contextFile, groupFiles } from './lib/diffModel.js'
import { buildTree, flattenTree } from './lib/fileTree.js'
import { fetchPull, parsePullUrl, pullLabel } from './lib/github.js'
import { useMediaQuery, useStored } from './lib/hooks.js'
import { nodeForFinding } from './lib/nodeTypes.js'
import { PRESETS } from './lib/presets.js'

const MAX_FILE_BYTES = 10 * 1024 * 1024
const NO_SELECTION = { findingId: null, nodeId: null }

const bundle = (items) => items.map(({ name, text }) => `// === file: ${name} ===\n${text.replace(/\n*$/, '')}`).join('\n\n')
const isDiffFile = ({ name, text }) => /\.(diff|patch)$/i.test(name) || (/(^[^.]+|\.(txt|log))$/i.test(name) && /^(diff --git |@@ -\d)/m.test(text))

async function readFiles(list) {
  const files = [...list]
  if (files.reduce((n, f) => n + f.size, 0) > MAX_FILE_BYTES) throw new Error('Those files are over 10 MB. Analyze a smaller diff.')
  const read = await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() })))
  const binary = read.find((f) => f.text.includes('\u0000'))
  if (binary) throw new Error(`${binary.name} is not a text file.`)
  return read
}

function Banner({ tone = 'info', icon: Icon, children, onDismiss }) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('flex shrink-0 animate-fade items-center gap-2 border-b px-3 py-1.5 text-[12px]', tone === 'error' ? 'text-rose-300' : 'text-zinc-400')}>
      <Icon className="size-3.5 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
      {onDismiss && <IconButton label="Dismiss" icon={X} onClick={onDismiss} className="!size-6" />}
    </div>
  )
}

export default function App() {
  const [source, setSource] = useState(null)
  const [draft, setDraft] = useState({ diff: '', context: '' })
  const [run, setRun] = useState(null)
  const [busy, setBusy] = useState('Loading…') // something is always loaded on arrival
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [rate, setRate] = useState(null)

  const [view, setView] = useStored('view', 'canvas')
  const [diffMode, setDiffMode] = useStored('diffMode', 'split')
  const [widths, setWidths] = useStored('widths', { left: 264, right: 384 })
  const [panels, setPanels] = useStored('panels', { left: true, right: true })
  const [ratio, setRatio] = useStored('ratio', 45)
  const [recent, setRecent] = useStored('recent', [])

  const [selection, setSelection] = useState(NO_SELECTION)
  const [openPath, setOpenPath] = useState(null)
  const [focus, setFocus] = useState(null)
  const [tab, setTab] = useState('impact')
  const [section, setSection] = useState('findings')
  const [fixFocus, setFixFocus] = useState(null)
  const [dialog, setDialog] = useState(null)
  const [inputTab, setInputTab] = useState('diff')
  const [aiSettings, setAiSettings] = useState(loadAiSettings)
  const [pane, setPane] = useState('canvas')
  const [drawer, setDrawer] = useState(false)
  const [dropping, setDropping] = useState(false)

  const wide = useMediaQuery('(min-width: 1100px)')
  const narrow = !useMediaQuery('(min-width: 768px)')

  const commandRef = useRef(null)
  const fileRef = useRef(null)
  const fileTarget = useRef(null)
  const ticket = useRef(0)
  const request = useRef(null)
  const sequence = useRef(0)
  const nonce = () => ++sequence.current

  // -------------------------------------------------------------------------
  // Loading
  // -------------------------------------------------------------------------

  const analyzeInput = useCallback(
    async ({ diff, context, source: nextSource, notice: nextNotice = null }) => {
      const mine = ++ticket.current
      setError(null)
      setBusy('Analyzing…')
      try {
        const data = await runAnalysis(diff, context)
        if (mine !== ticket.current) return false
        const files = groupFiles(data.files)
        const first = data.result.findings.find((f) => f.category !== 'hygiene' && files.some((x) => x.path === f.file))
        setRun({ id: mine, input: { diff, context }, result: data.result, files, sources: data.sources, skipped: data.result.skipped })
        setDraft({ diff, context })
        setSource(nextSource)
        setNotice(nextNotice)
        setOpenPath(first?.file ?? files[0]?.path ?? null)
        setFocus(first ? { path: first.file, anchor: focusAnchor(first), nonce: ++sequence.current } : null)
        setSelection(NO_SELECTION)
        setTab('impact')
        setSection('findings')
        setFixFocus(null)
        if (nextSource.kind !== 'github') history.replaceState(null, '', location.pathname)
        return true
      } catch (failure) {
        if (failure.name !== 'CancelledError' && mine === ticket.current) setError(`The analysis failed on this input: ${failure.message}`)
        return false
      } finally {
        if (mine === ticket.current) setBusy(null)
      }
    },
    [],
  )

  const cancel = useCallback(() => {
    ticket.current++
    request.current?.abort()
    cancelAnalysis()
    setBusy(null)
  }, [])

  const openPull = useCallback(
    async (ref) => {
      cancel()
      const controller = new AbortController()
      request.current = controller
      const mine = ticket.current
      setError(null)
      setDialog(null)
      setBusy(`Fetching ${pullLabel(ref)}…`)
      try {
        const { diff, meta, rate: nextRate, partial } = await fetchPull(ref, { signal: controller.signal, onProgress: (message) => mine === ticket.current && setBusy(message) })
        if (mine !== ticket.current) return
        setRate(nextRate)
        const note = partial && [
          partial.loaded < partial.total ? `Too large for one download: analyzed the first ${partial.loaded.toLocaleString()} of ${partial.total.toLocaleString()} files.` : `Too large for one download: rebuilt from ${partial.loaded.toLocaleString()} per-file patches.`,
          partial.missing.length ? `GitHub sent no patch for ${partial.missing.length} of them (binary or very large).` : '',
        ].join(' ')
        const loaded = await analyzeInput({ diff, context: '', source: { kind: 'github', label: `${pullLabel(ref)} · ${meta.title}`, href: meta.url, pull: meta }, notice: note })
        if (!loaded) return
        history.replaceState(null, '', `?pr=${ref.owner}/${ref.repo}/${ref.number}`)
        setRecent((list) => [{ ...ref, label: pullLabel(ref), title: meta.title }, ...list.filter((item) => item.label !== pullLabel(ref))].slice(0, 5))
      } catch (failure) {
        if (failure.name === 'AbortError' || mine !== ticket.current) return
        if (failure.rate?.remaining != null) setRate(failure.rate)
        setError(failure.message)
        setBusy(null)
      }
    },
    [analyzeInput, cancel, setRecent],
  )

  const loadSample = useCallback(
    (id) => {
      const preset = PRESETS.find((p) => p.id === id)
      cancel()
      setDialog(null)
      analyzeInput({ diff: preset.diff, context: preset.context, source: { kind: 'sample', label: `Sample: ${preset.short}` } })
    },
    [analyzeInput, cancel],
  )

  const loadFiles = useCallback(
    async (list, target) => {
      if (!list?.length) return
      try {
        const read = await readFiles(list)
        const names = read.map((f) => f.name).join(', ')
        if (target === 'context') {
          setDraft((current) => ({ ...current, context: [current.context.trimEnd(), bundle(read)].filter(Boolean).join('\n\n') }))
          return
        }
        // Diffs are the change; any source files dropped with them are the callers to check.
        const diffs = read.filter(isDiffFile)
        const others = read.filter((f) => !isDiffFile(f))
        const diff = diffs.length ? diffs.map((f) => f.text.replace(/\n*$/, '\n')).join('') : bundle(others)
        if (target === 'diff') {
          setDraft((current) => ({ ...current, diff }))
          return
        }
        cancel()
        analyzeInput({ diff, context: diffs.length && others.length ? bundle(others) : '', source: { kind: 'file', label: names } })
      } catch (failure) {
        setError(failure.message)
      }
    },
    [analyzeInput, cancel],
  )

  const stale = !!run && (draft.diff !== run.input.diff || draft.context !== run.input.context)

  const analyzeDraft = useCallback(() => {
    if (!draft.diff.trim()) return
    cancel()
    setDialog(null)
    const unchanged = run && draft.diff === run.input.diff
    analyzeInput({ ...draft, source: unchanged ? source : { kind: 'paste', label: 'Pasted input' } })
  }, [draft, run, source, analyzeInput, cancel])

  // A ?pr= link opens that pull request; otherwise arrive on the first sample, already analyzed.
  useEffect(() => {
    const query = new URLSearchParams(location.search).get('pr')
    const ref = query && parsePullUrl(query.replace(/^([^/]+\/[^/]+)\/(\d+)$/, '$1#$2'))
    if (ref) openPull(ref)
    else loadSample(PRESETS[0].id)
  }, [openPull, loadSample])

  const startOver = useCallback(() => {
    cancel()
    setRun(null)
    setSource(null)
    setDraft({ diff: '', context: '' })
    setSelection(NO_SELECTION)
    setOpenPath(null)
    setError(null)
    setNotice(null)
    setDrawer(false)
    setPane('canvas')
    history.replaceState(null, '', location.pathname)
  }, [cancel])

  // -------------------------------------------------------------------------
  // Selection
  // -------------------------------------------------------------------------

  const result = run?.result
  const order = useMemo(() => (run ? flattenTree(buildTree(run.files)).map((f) => f.path) : []), [run])
  const risks = useMemo(() => result?.findings.filter((f) => f.category !== 'hygiene') ?? [], [result])
  const selectedFinding = risks.find((f) => f.id === selection.findingId)
  const canvasSelected = selection.nodeId ?? (selectedFinding && result ? nodeForFinding(selectedFinding, result.graph) : null)

  const openedFile = useMemo(() => {
    if (!run || !openPath) return null
    const changed = run.files.find((f) => f.path === openPath)
    if (changed) return changed
    const context = run.sources.find((s) => s.path === openPath)
    return context ? contextFile(context) : null
  }, [run, openPath])
  const annotations = useMemo(() => (result ? annotationsFor(openedFile, result) : []), [openedFile, result])

  const canOpen = (path) => !!run && (run.files.some((f) => f.path === path) || run.sources.some((s) => s.path === path))

  /** Bring a pane forward in whichever layout is showing. */
  const reveal = (target) => {
    if (narrow) setPane(target)
    else if (target === 'inspector') {
      if (wide) setPanels((p) => ({ ...p, right: true }))
      else setDrawer(true)
    } else if (target !== 'files' && view !== 'split' && view !== target) setView(target)
  }

  const openFile = (path, line, side = 'new', show = true) => {
    if (!canOpen(path) && !run?.skipped.some((s) => s.path === path)) return
    setOpenPath(path)
    setFocus(line ? { path, anchor: anchorKey(side, line), nonce: nonce() } : null)
    if (show) reveal('diff')
    setDrawer(false)
  }

  const selectFinding = (finding) => {
    setSelection({ findingId: finding?.id ?? null, nodeId: null })
    if (finding && canOpen(finding.file)) {
      setOpenPath(finding.file)
      setFocus({ path: finding.file, anchor: focusAnchor(finding), nonce: nonce() })
    }
  }

  const showFinding = (finding) => {
    setTab('impact')
    setSection('findings')
    selectFinding(finding)
  }

  const actions = {
    selectFinding,
    canOpen,
    selectNode: (id) => {
      setSelection({ findingId: null, nodeId: id })
      if (id && (narrow || !wide || !panels.right)) reveal('inspector')
    },
    showInDiff: (finding) => {
      selectFinding(finding)
      reveal('diff')
      setDrawer(false)
    },
    showOnGraph: (finding) => {
      selectFinding(finding)
      reveal('canvas')
      setDrawer(false)
    },
    openNode: (node) => node.path && openFile(node.path, node.line, node.removed ? 'old' : 'new'),
    openConsumer: (consumer) => {
      openFile(consumer.path, consumer.reasons.find((r) => r.broken)?.line ?? consumer.reasons[0]?.line, 'new', false)
      setSelection({ findingId: null, nodeId: `consumer:${consumer.path}` })
    },
    editContext: () => {
      setInputTab('context')
      setDialog('input')
    },
  }

  const stepFinding = (direction) => {
    if (!risks.length) return
    const at = risks.findIndex((f) => f.id === selection.findingId)
    const next = risks[at < 0 ? (direction > 0 ? 0 : risks.length - 1) : (at + direction + risks.length) % risks.length]
    showFinding(next)
  }

  const stepFile = (direction) => {
    const at = order.indexOf(openPath)
    openFile(order[at < 0 ? 0 : (at + direction + order.length) % order.length], null, 'new', false)
  }

  const togglePanel = (side) => {
    if (side === 'right' && !wide) setDrawer((open) => !open)
    else setPanels((p) => ({ ...p, [side]: !p[side] }))
  }

  // -------------------------------------------------------------------------
  // Commands and keys
  // -------------------------------------------------------------------------

  const pickFiles = (target) => {
    fileTarget.current = target
    fileRef.current.click()
  }
  const showInput = (which) => {
    setInputTab(which)
    setDialog('input')
  }
  const focusCommand = () => commandRef.current?.focus()

  const commands = [
    { id: 'upload', section: 'Open', label: 'Open a .diff or .patch file', icon: Upload, keywords: 'upload', run: () => pickFiles(null) },
    ...(run ? [{ id: 'start', section: 'Open', label: 'Go to the start screen', icon: House, keywords: 'home close new', run: startOver }] : []),
    { id: 'paste', section: 'Open', label: 'Paste a diff or code', icon: ClipboardPaste, keywords: 'edit input', run: () => showInput('diff') },
    { id: 'context', section: 'Open', label: 'Edit repo context', icon: FileText, keywords: 'consumers callers downstream', run: () => showInput('context') },
    ...PRESETS.map((p) => ({ id: p.id, section: 'Samples', label: `Load sample: ${p.short}`, icon: FileDiff, keywords: p.description, run: () => loadSample(p.id) })),
    ...recent.map((item) => ({ id: item.label, section: 'Recent', label: `${item.label} ${item.title}`, icon: History, run: () => openPull(item) })),
    ...(run
      ? [
          { id: 'canvas', section: 'View', label: 'Show canvas', icon: Waypoints, hint: '1', run: () => (narrow ? setPane('canvas') : setView('canvas')) },
          { id: 'diff', section: 'View', label: 'Show diff', icon: FileDiff, hint: '2', run: () => (narrow ? setPane('diff') : setView('diff')) },
          { id: 'split', section: 'View', label: 'Show canvas and diff', icon: Rows2, hint: '3', run: () => setView('split') },
          { id: 'layout', section: 'View', label: `Use ${diffMode === 'split' ? 'unified' : 'side-by-side'} diff`, icon: Columns2, hint: 'U', run: () => setDiffMode(diffMode === 'split' ? 'unified' : 'split') },
          { id: 'next', section: 'Review', label: 'Next finding', icon: TriangleAlert, hint: 'J', run: () => stepFinding(1) },
          { id: 'fixes', section: 'Review', label: 'Open the fix checklist', icon: ListChecks, run: () => { setSelection(NO_SELECTION); setTab('fix'); reveal('inspector') } },
          { id: 'comment', section: 'Review', label: 'Copy PR comment', icon: Copy, keywords: 'markdown report', run: () => copyText(result.comment) },
          { id: 'report', section: 'Review', label: 'Download report', icon: Download, keywords: 'markdown export', run: () => downloadText('blastradius-report.md', result.comment) },
        ]
      : []),
    { id: 'ai', section: 'Settings', label: 'AI fixes: set your API key', icon: Sparkles, keywords: 'anthropic openai model', run: () => setDialog('ai') },
    { id: 'keys', section: 'Settings', label: 'Keyboard shortcuts', icon: Keyboard, hint: '?', run: () => setDialog('shortcuts') },
  ]

  const onKey = useRef(null)
  onKey.current = (event) => {
    const mod = event.metaKey || event.ctrlKey
    if (mod && event.key.toLowerCase() === 'k') {
      event.preventDefault()
      setDialog(null)
      focusCommand()
      return
    }
    if (mod && event.key === 'Enter') {
      if (dialog === 'input' || (!dialog && stale)) {
        event.preventDefault()
        analyzeDraft()
      }
      return
    }
    if (dialog || mod || event.altKey || event.defaultPrevented || event.target.closest('input, textarea, select')) return
    const handlers = {
      Escape: () => {
        setSelection(NO_SELECTION)
        setDrawer(false)
      },
      1: () => (narrow ? setPane('canvas') : setView('canvas')),
      2: () => (narrow ? setPane('diff') : setView('diff')),
      3: () => setView('split'),
      j: () => run && stepFinding(1),
      k: () => run && stepFinding(-1),
      u: () => setDiffMode(diffMode === 'split' ? 'unified' : 'split'),
      '[': () => togglePanel('left'),
      ']': () => togglePanel('right'),
      '?': () => setDialog('shortcuts'),
    }
    const handler = handlers[event.key]
    if (handler) {
      event.preventDefault()
      handler()
    }
  }

  // Pasting a PR link or a diff anywhere outside a text field opens it.
  const onPaste = useRef(null)
  onPaste.current = (event) => {
    if (dialog || event.target.closest?.('input, textarea')) return
    const text = event.clipboardData?.getData('text') ?? ''
    const ref = text.length < 300 && parsePullUrl(text)
    if (ref) openPull(ref)
    else if (/^diff --git /m.test(text)) {
      cancel()
      analyzeInput({ diff: text, context: '', source: { kind: 'paste', label: 'Pasted input' } })
    }
  }

  const onDrop = useRef(null)
  onDrop.current = (files) => loadFiles(files, dialog === 'input' ? inputTab : null)

  useEffect(() => {
    let depth = 0
    const carriesFiles = (e) => e.dataTransfer?.types.includes('Files')
    const listeners = {
      keydown: (e) => onKey.current(e),
      paste: (e) => onPaste.current(e),
      dragenter: (e) => {
        if (!carriesFiles(e)) return
        e.preventDefault()
        depth++
        setDropping(true)
      },
      dragover: (e) => carriesFiles(e) && e.preventDefault(),
      dragleave: (e) => {
        if (!carriesFiles(e)) return
        if (--depth <= 0) setDropping(false)
      },
      drop: (e) => {
        if (!carriesFiles(e)) return
        e.preventDefault()
        depth = 0
        setDropping(false)
        onDrop.current(e.dataTransfer.files)
      },
    }
    for (const [name, listener] of Object.entries(listeners)) window.addEventListener(name, listener)
    return () => {
      for (const [name, listener] of Object.entries(listeners)) window.removeEventListener(name, listener)
    }
  }, [])

  // -------------------------------------------------------------------------
  // Layout
  // -------------------------------------------------------------------------

  const shown = narrow ? (pane === 'diff' || pane === 'canvas' ? pane : null) : view
  const showCanvas = shown === 'canvas' || shown === 'split'
  const showDiff = shown === 'diff' || shown === 'split'
  const contextFiles = useMemo(() => splitBundle(draft.context, 'context.ts').length, [draft.context])

  const explorer = <Explorer run={run} selectedPath={openPath} onOpenFile={(path) => openFile(path)} onOpenSymbol={(item) => openFile(item.file, item.line, item.status === 'removed' ? 'old' : 'new')} onOpenConsumer={(c) => openFile(c.path, c.reasons.find((r) => r.broken)?.line ?? c.reasons[0]?.line)} />

  const inspector = run ? (
    <Inspector
      key={run.id}
      run={run}
      selection={selection}
      tab={tab}
      onTab={setTab}
      section={section}
      onSection={setSection}
      fixFocus={fixFocus}
      onShowFix={(id) => {
        setTab('fix')
        setFixFocus({ id, nonce: nonce() })
      }}
      aiSettings={aiSettings}
      onOpenSettings={() => setDialog('ai')}
      actions={actions}
    />
  ) : (
    <EmptyState icon={ListChecks} title="Impact and fixes">
      The risk score, findings and suggested fixes for your change appear here.
    </EmptyState>
  )

  return (
    <div className="flex h-full flex-col">
      <CommandBar inputRef={commandRef} commands={commands} busy={busy} onCancel={cancel} onOpenPull={openPull} onHome={startOver}>
        <IconButton label="Open a .diff or .patch file" icon={Upload} onClick={() => pickFiles(null)} />
        <IconButton label="Edit input and repo context" icon={ClipboardPaste} onClick={() => showInput('diff')} />
        <IconButton label="AI fixes settings" icon={Sparkles} onClick={() => setDialog('ai')} className={aiSettings ? '!text-zinc-100' : undefined} />
        {!narrow && (
          <>
            <span className="mx-1 h-4 w-px bg-line" />
            <IconButton label="Toggle explorer" icon={PanelLeft} active={panels.left} onClick={() => togglePanel('left')} />
            <IconButton label="Toggle inspector" icon={PanelRight} active={wide ? panels.right : drawer} onClick={() => togglePanel('right')} />
          </>
        )}
      </CommandBar>

      {error && (
        <Banner tone="error" icon={TriangleAlert} onDismiss={() => setError(null)}>
          {error}
        </Banner>
      )}
      {notice && (
        <Banner icon={TriangleAlert} onDismiss={() => setNotice(null)}>
          {notice}
        </Banner>
      )}
      {stale && (
        <Banner icon={RefreshCw}>
          <span className="mr-2">Input changed. These results are from the previous run.</span>
          <Button onClick={analyzeDraft} disabled={!draft.diff.trim()} className="!h-6">
            Re-analyze
          </Button>
        </Banner>
      )}

      {narrow && (
        <div className="flex shrink-0 justify-center border-b py-1.5">
          <Segmented label="Pane" value={pane} onChange={setPane} items={[{ id: 'files', label: 'Files' }, { id: 'canvas', label: 'Canvas' }, { id: 'diff', label: 'Diff' }, { id: 'inspector', label: 'Impact' }]} />
        </div>
      )}

      <main className={cx('relative flex min-h-0 flex-1 transition-opacity', busy && run && 'opacity-60')} aria-busy={!!busy}>
        {(narrow ? pane === 'files' : panels.left) && (
          <>
            <nav aria-label="Explorer" className="min-h-0 shrink-0" style={{ width: narrow ? '100%' : wide ? widths.left : Math.min(widths.left, 240) }}>
              {explorer}
            </nav>
            {!narrow && <Splitter label="Resize explorer" side="left" value={widths.left} min={200} max={460} onChange={(left) => setWidths((w) => ({ ...w, left }))} />}
          </>
        )}

        <section aria-label="Workspace" className={cx('flex min-w-0 flex-1 flex-col', narrow && !showCanvas && !showDiff && 'hidden')}>
          {!narrow && run && (
            <div className="flex h-10 shrink-0 items-center gap-2 border-b px-2">
              <Segmented label="Workspace view" value={view} onChange={setView} items={[{ id: 'canvas', label: 'Canvas', icon: Waypoints }, { id: 'diff', label: 'Diff', icon: FileDiff }, { id: 'split', label: 'Both', icon: Rows2 }]} />
              {source?.pull && (
                <span className="min-w-0 truncate text-[12px] text-zinc-500">
                  <span className="text-zinc-300">{source.pull.title}</span> · {source.pull.author} · {source.pull.draft ? 'draft' : source.pull.state}
                </span>
              )}
            </div>
          )}
          {!run ? (
            busy ? (
              <EmptyState icon={RefreshCw} title={busy} />
            ) : (
              <Welcome onFocusCommand={focusCommand} onUpload={() => pickFiles(null)} onPaste={() => showInput('diff')} onSample={loadSample} recent={recent} onRecent={openPull} />
            )
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className={cx('min-h-0', !showCanvas && 'hidden')} style={{ flex: shown === 'split' ? `0 0 ${ratio}%` : '1 1 0%' }}>
                <Canvas key={run.id} graph={result.graph} selectedId={canvasSelected} onSelect={actions.selectNode} onOpen={actions.openNode} />
              </div>
              {shown === 'split' && <Splitter label="Resize canvas and diff" side="top" value={ratio} min={20} max={75} onChange={setRatio} />}
              <div className={cx('min-h-0 flex-1', !showDiff && 'hidden')}>
                <DiffViewer
                  file={openedFile}
                  skippedReason={run.skipped.find((s) => s.path === openPath)?.reason}
                  annotations={annotations}
                  mode={narrow ? 'unified' : diffMode}
                  onMode={narrow ? undefined : setDiffMode}
                  selectedFindingId={selection.findingId}
                  focus={focus?.path === openPath ? focus : null}
                  onSelectFinding={(id) => {
                    const finding = risks.find((f) => f.id === id)
                    if (!finding) return
                    setTab('impact')
                    setSection('findings')
                    setSelection({ findingId: id, nodeId: null })
                    reveal('inspector')
                  }}
                  position={order.includes(openPath) ? { index: order.indexOf(openPath), total: order.length } : null}
                  onStepFile={stepFile}
                />
              </div>
            </div>
          )}
        </section>

        {wide && panels.right && <Splitter label="Resize inspector" side="right" value={widths.right} min={320} max={620} onChange={(right) => setWidths((w) => ({ ...w, right }))} />}
        {/* One element for all three layouts, so its state survives a window resize. */}
        <aside
          aria-label="Impact and fix inspector"
          className={cx(
            'min-h-0 shrink-0',
            narrow ? (pane === 'inspector' ? 'w-full' : 'hidden') : wide ? (panels.right ? '' : 'hidden') : drawer ? 'absolute inset-y-0 right-0 z-20 w-[min(400px,100%)] border-l bg-canvas shadow-2xl shadow-black' : 'hidden',
          )}
          style={wide && !narrow ? { width: widths.right } : undefined}
        >
          {inspector}
        </aside>

        {dropping && (
          <div className="pointer-events-none absolute inset-2 z-40 grid place-items-center rounded-lg border border-dashed border-zinc-400 bg-canvas/95">
            <div className="text-center">
              <Upload className="mx-auto size-5 text-zinc-300" />
              <p className="mt-2 text-[14px] font-medium">Drop to analyze</p>
              <p className="text-[12px] text-zinc-500">.diff or .patch, optionally with the source files that call it</p>
            </div>
          </div>
        )}
      </main>

      <StatusBar source={source} run={run} rate={rate} onShortcuts={() => setDialog('shortcuts')} />

      <input
        ref={fileRef}
        type="file"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="file-input"
        onChange={(e) => {
          loadFiles(e.target.files, fileTarget.current)
          e.target.value = ''
          fileTarget.current = null
        }}
      />
      <SourceDialog open={dialog === 'input'} tab={inputTab} onTab={setInputTab} draft={draft} onDraft={setDraft} contextFiles={contextFiles} onAnalyze={analyzeDraft} onClose={() => setDialog(null)} onLoadFile={pickFiles} />
      <AiSettings
        open={dialog === 'ai'}
        settings={aiSettings}
        onClose={() => setDialog(null)}
        onSave={(next) => {
          saveAiSettings(next)
          setAiSettings(next)
          setDialog(null)
        }}
      />
      <Shortcuts open={dialog === 'shortcuts'} onClose={() => setDialog(null)} />
    </div>
  )
}
