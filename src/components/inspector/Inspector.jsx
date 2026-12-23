import { LEVELS } from '../../engine/severity.js'
import { cx, Segmented, Tabs } from '../ui.jsx'
import { useAiFixes } from './AiFix.jsx'
import Downstream from './Downstream.jsx'
import Factors from './Factors.jsx'
import Findings from './Findings.jsx'
import Fixes from './Fixes.jsx'
import NodeDetail from './NodeDetail.jsx'
import Report from './Report.jsx'
import Tests from './Tests.jsx'

const TONE = {
  critical: { text: 'text-rose-400', bar: 'bg-rose-500' },
  high: { text: 'text-rose-300', bar: 'bg-rose-400' },
  moderate: { text: 'text-zinc-100', bar: 'bg-zinc-300' },
  low: { text: 'text-emerald-400', bar: 'bg-emerald-400' },
}

function Stat({ label, value, danger, onClick }) {
  return (
    <button type="button" onClick={onClick} className="min-w-0 flex-1 border-r px-3 py-1.5 text-left transition-colors last:border-r-0 hover:bg-hover">
      <span className={cx('block text-[15px] leading-5 font-semibold tabular-nums', danger && value > 0 ? 'text-rose-300' : 'text-zinc-100')}>{value}</span>
      <span className="block truncate text-[11px] text-zinc-500">{label}</span>
    </button>
  )
}

function Score({ result, onSection }) {
  const { score, stats, services } = result
  const level = LEVELS[score.level]
  const tone = score.value === 0 ? TONE.low : TONE[score.level]
  return (
    <section aria-label="Risk summary" className="shrink-0 border-b">
      <div className="flex items-end gap-3 px-3 pt-3 pb-2.5">
        <div className="flex items-baseline gap-1" role="meter" aria-label="Risk score" aria-valuemin={0} aria-valuemax={100} aria-valuenow={score.value}>
          <span className={cx('text-[34px] leading-none font-semibold tracking-[-0.03em] tabular-nums', tone.text)} data-testid="risk-score">
            {score.value}
          </span>
          <span className="text-[12px] text-zinc-600">/100</span>
        </div>
        <div className="min-w-0 pb-px">
          <p className="truncate text-[13px] leading-4 font-medium text-zinc-100">{score.value === 0 ? 'No risk detected' : level.label}</p>
          <p className="truncate text-[12px] leading-4 text-zinc-500">{score.value === 0 ? 'Nothing breaking was found' : level.verdict}</p>
        </div>
      </div>
      <div className="mx-3 mb-2.5 h-0.5 bg-line">
        <div className={cx('h-0.5 transition-[width] duration-500', tone.bar)} style={{ width: `${score.value}%` }} />
      </div>
      <div className="flex border-t">
        <Stat label="Breaking" value={stats.breaking} danger onClick={() => onSection('findings')} />
        <Stat label="Broken callers" value={stats.broken} danger onClick={() => onSection('downstream')} />
        <Stat label="Services" value={services.length} onClick={() => onSection('downstream')} />
      </div>
    </section>
  )
}

export default function Inspector({ run, selection, tab, onTab, section, onSection, fixFocus, onShowFix, aiSettings, onOpenSettings, actions }) {
  const { result } = run
  const ai = useAiFixes(run, aiSettings)
  const risks = result.findings.filter((f) => f.category !== 'hygiene')
  const node = result.graph.nodes.find((n) => n.id === selection.nodeId)
  const testCount = result.tests.vitest.cases.length + result.tests.playwright.cases.length
  const aiProps = { ai, settings: aiSettings, onOpenSettings }

  const openSection = (next) => {
    actions.selectNode(null)
    onTab('impact')
    onSection(next)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Score result={result} onSection={openSection} />
      {node ? (
        <NodeDetail
          key={node.id}
          node={node}
          graph={result.graph}
          fixes={result.fixes}
          findings={result.findings}
          openable={!!node.path && actions.canOpen(node.path)}
          onBack={() => actions.selectNode(null)}
          onSelectNode={actions.selectNode}
          onSelectFinding={(finding) => {
            actions.selectNode(null)
            onTab('impact')
            onSection('findings')
            actions.selectFinding(finding)
          }}
          onShowFix={(id) => {
            actions.selectNode(null)
            onShowFix(id)
          }}
          onOpen={actions.openNode}
        />
      ) : null}
      {/* Panes stay mounted so checklist progress, filters and scroll survive switching. */}
      <div className={cx('min-h-0 flex-1 flex-col', node ? 'hidden' : 'flex')}>
        <Tabs
          label="Inspector"
          value={tab}
          onChange={onTab}
          items={[
            { id: 'impact', label: 'Impact', count: risks.length },
            { id: 'fix', label: 'Fix', count: result.fixes.length },
            { id: 'tests', label: 'Tests', count: testCount },
            { id: 'report', label: 'Report' },
          ]}
        />
        <div className={cx('min-h-0 flex-1 flex-col', tab === 'impact' ? 'flex' : 'hidden')}>
          <div className="flex h-10 shrink-0 items-center border-b px-3">
            <Segmented
              label="Impact view"
              value={section}
              onChange={onSection}
              items={[
                { id: 'findings', label: 'Findings', count: risks.length },
                { id: 'downstream', label: 'Downstream', count: result.services.length },
                { id: 'factors', label: 'Factors' },
              ]}
            />
          </div>
          <div className={cx('min-h-0 flex-1 overflow-auto', section !== 'findings' && 'hidden')}>
            <Findings findings={risks} fixes={result.fixes} selectedId={selection.findingId} onSelect={actions.selectFinding} onShowDiff={actions.showInDiff} onShowGraph={actions.showOnGraph} {...aiProps} />
          </div>
          {section === 'downstream' && (
            <div className="min-h-0 flex-1 overflow-auto">
              <Downstream services={result.services} onOpenConsumer={actions.openConsumer} onEditContext={actions.editContext} />
            </div>
          )}
          {section === 'factors' && (
            <div className="min-h-0 flex-1 overflow-auto">
              <Factors score={result.score} />
            </div>
          )}
        </div>
        <div className={cx('min-h-0 flex-1 overflow-auto', tab !== 'fix' && 'hidden')}>
          <Fixes fixes={result.fixes} findings={result.findings} focus={fixFocus} onShowDiff={actions.showInDiff} {...aiProps} />
        </div>
        {tab === 'tests' && (
          <div className="min-h-0 flex-1">
            <Tests tests={result.tests} />
          </div>
        )}
        {tab === 'report' && (
          <div className="min-h-0 flex-1">
            <Report comment={result.comment} />
          </div>
        )}
      </div>
    </div>
  )
}
