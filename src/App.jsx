import { RefreshCw, ShieldCheck, TriangleAlert, Waypoints } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import DependencyGraph from './components/DependencyGraph.jsx'
import ImpactPanel from './components/ImpactPanel.jsx'
import InputPanel from './components/InputPanel.jsx'
import NodeInspector from './components/NodeInspector.jsx'
import RemediationPanel from './components/RemediationPanel.jsx'
import RiskOverview from './components/RiskOverview.jsx'
import SymbolInventory from './components/SymbolInventory.jsx'
import { Panel, PanelHeader } from './components/ui.jsx'
import { analyze } from './engine/analyze.js'
import { splitBundle } from './engine/diff.js'
import { PRESETS } from './lib/presets.js'

let runCounter = 0
function runAnalysis(diff, context) {
  const input = { diff, context }
  try {
    return { id: ++runCounter, input, result: analyze(diff, context), error: null }
  } catch (error) {
    console.error(error)
    return { id: ++runCounter, input, result: analyze('', ''), error: error.message }
  }
}

const touchedPaths = (diff) => [...diff.matchAll(/^(?:\+\+\+|---) (?:[ab]\/)?(\S+)/gm)].map((m) => m[1])

/** A pasted diff that shares no file with the preset makes its context irrelevant. */
function isForeignContext(diff, context) {
  const preset = PRESETS.find((p) => p.context === context)
  if (!preset || !diff.trim() || diff === preset.diff) return false
  const own = new Set(touchedPaths(preset.diff))
  return !touchedPaths(diff).some((path) => path !== '/dev/null' && own.has(path))
}

function Logo() {
  return (
    <svg viewBox="0 0 32 32" className="size-7" aria-hidden="true">
      <circle cx="16" cy="16" r="14" fill="none" stroke="#f43f5e" strokeOpacity="0.3" strokeWidth="1.5" />
      <circle cx="16" cy="16" r="8.5" fill="none" stroke="#f43f5e" strokeOpacity="0.65" strokeWidth="1.5" />
      <circle cx="16" cy="16" r="3.5" fill="#f43f5e" />
    </svg>
  )
}

export default function App() {
  const [presetId, setPresetId] = useState(PRESETS[0].id)
  const [diff, setDiff] = useState(PRESETS[0].diff)
  const [context, setContext] = useState(PRESETS[0].context)
  const [run, setRun] = useState(() => runAnalysis(PRESETS[0].diff, PRESETS[0].context))
  const [running, setRunning] = useState(false)
  const [selectedId, setSelectedId] = useState(null)
  const [impactTab, setImpactTab] = useState('warnings')
  const [remedyTab, setRemedyTab] = useState('fixes')
  const [focusFix, setFocusFix] = useState(null)

  const { result } = run
  const stale = run.input.diff !== diff || run.input.context !== context
  const contextFiles = useMemo(() => splitBundle(context, 'context.ts').length, [context])
  const selected = result.graph.nodes.find((n) => n.id === selectedId) ?? null

  const execute = useCallback((nextDiff, nextContext) => {
    setRunning(true)
    setSelectedId(null)
    setFocusFix(null)
    // Yield two frames so the button shows progress before the synchronous parse.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        setRun(runAnalysis(nextDiff, nextContext))
        setRunning(false)
      }),
    )
  }, [])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && diff.trim()) {
        e.preventDefault()
        execute(diff, context)
      } else if (e.key === 'Escape') setSelectedId(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [diff, context, execute])

  function loadPreset(id) {
    const preset = PRESETS.find((p) => p.id === id)
    setPresetId(id)
    setDiff(preset.diff)
    setContext(preset.context)
    execute(preset.diff, preset.context)
  }

  const editDiff = (value) => {
    setDiff(value)
    setPresetId(PRESETS.find((p) => p.diff === value)?.id ?? null)
  }

  const showFix = (id) => {
    setRemedyTab('fixes')
    setFocusFix({ id })
  }

  return (
    <div className="flex min-h-full flex-col xl:h-full">
      <header className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-2.5">
        <Logo />
        <div className="min-w-0">
          <h1 className="text-[15px] leading-5 font-semibold tracking-tight">BlastRadius</h1>
          <p className="truncate text-[11.5px] leading-4 text-zinc-500">Autonomous PR &amp; Dependency Risk Analyzer</p>
        </div>
        <div className="ml-auto flex items-center gap-2 text-[11px]">
          {!stale && result.stats.files > 0 && (
            <span className="hidden font-mono text-zinc-500 md:inline">
              parsed {result.stats.files} changed + {result.stats.contextFiles} context files in {Math.max(1, Math.round(result.durationMs))} ms
            </span>
          )}
          <span className="flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/8 px-2.5 py-1 font-medium text-emerald-300" title="No server, no uploads: your code never leaves this tab">
            <ShieldCheck className="size-3.5" />
            <span className="hidden sm:inline">Runs 100% in your browser</span>
            <span className="sm:hidden">Local</span>
          </span>
        </div>
      </header>

      {(run.error || stale) && (
        <div role="status" className="flex shrink-0 animate-fade items-center gap-2 border-b border-line bg-white/2 px-4 py-1.5 text-[12px]">
          {run.error ? (
            <>
              <TriangleAlert className="size-3.5 text-rose-400" />
              <span className="text-rose-200">The analysis failed on this input: {run.error}</span>
            </>
          ) : (
            <>
              <RefreshCw className="size-3.5 text-amber-300" />
              <span className="text-zinc-400">Input changed. These results are from the previous run.</span>
              <button type="button" onClick={() => execute(diff, context)} disabled={!diff.trim()} className="rounded-md px-1.5 py-0.5 font-medium text-indigo-300 hover:bg-accent/15 disabled:opacity-40">
                Re-run analysis
              </button>
            </>
          )}
        </div>
      )}

      <main className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] gap-2.5 p-2.5 lg:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)_380px] xl:grid-rows-[minmax(0,1fr)] 2xl:grid-cols-[360px_minmax(0,1fr)_440px]">
        <div className="flex min-h-0 min-w-0 flex-col gap-2.5 lg:row-span-2 xl:row-span-1 xl:overflow-y-auto">
          <InputPanel
            diff={diff}
            context={context}
            onDiffChange={editDiff}
            onContextChange={setContext}
            presetId={presetId}
            onPreset={loadPreset}
            onRun={() => execute(diff, context)}
            onClear={() => {
              setDiff('')
              setContext('')
              setPresetId(null)
            }}
            stale={stale}
            running={running}
            contextFiles={contextFiles}
            foreignContext={isForeignContext(diff, context)}
          />
          <SymbolInventory inventory={result.inventory} />
        </div>

        <div className="flex min-h-0 min-w-0 flex-col gap-2.5 transition-opacity duration-200 xl:overflow-y-auto" style={{ opacity: running ? 0.45 : 1 }} aria-busy={running}>
          <RiskOverview result={result} onOpen={setImpactTab} />
          <Panel className="flex h-[460px] shrink-0 flex-col overflow-hidden 2xl:h-[560px]" aria-label="Dependency graph">
            <PanelHeader
              icon={Waypoints}
              title="Blast radius graph"
              aside={
                <span className="text-[10.5px] text-zinc-500">
                  {result.graph.nodes.length} nodes · {result.graph.edges.length} edges{result.graph.hidden ? ` · ${result.graph.hidden} unconnected files hidden` : ''} · click a node
                </span>
              }
            />
            <div className="min-h-0 flex-1">
              <DependencyGraph
                key={run.id}
                graph={result.graph}
                selectedId={selectedId}
                onSelect={setSelectedId}
                inspector={selected && <NodeInspector key={selected.id} node={selected} graph={result.graph} fixes={result.fixes} onClose={() => setSelectedId(null)} onSelect={setSelectedId} onShowFix={showFix} />}
              />
            </div>
          </Panel>
          <ImpactPanel key={run.id} result={result} tab={impactTab} onTab={setImpactTab} onSelect={(id) => id && setSelectedId(id)} />
        </div>

        <div className="flex min-h-0 min-w-0 flex-col lg:col-start-2 xl:col-start-auto" style={{ opacity: running ? 0.45 : 1 }}>
          <RemediationPanel result={result} runId={run.id} tab={remedyTab} onTab={setRemedyTab} focusFix={focusFix} />
        </div>
      </main>
    </div>
  )
}
