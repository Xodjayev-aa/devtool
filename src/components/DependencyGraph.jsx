import { Maximize2, Minus, Plus, Waypoints } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CENTER_CHAR_W, CHAR_W, LABEL_X, layoutGraph, SUB_CHAR_W } from '../lib/graphLayout.js'
import { NODE_TYPES } from '../lib/nodeTypes.js'
import { cx, EmptyState, SEVERITY_STYLES } from './ui.jsx'

const truncate = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
const truncateMiddle = (text, max) => (text.length > max ? `${text.slice(0, Math.ceil(max / 2) - 1)}…${text.slice(-Math.floor(max / 2))}` : text)
const METHOD_COLORS = { GET: '#38bdf8', POST: '#34d399', PUT: '#fbbf24', PATCH: '#fbbf24', DELETE: '#f43f5e', ALL: '#a78bfa' }
const MIN_ZOOM = 0.2
const MAX_ZOOM = 2.5

function Node({ node, primary, selected, dimmed, onSelect, onHover }) {
  const { icon: Icon, label: typeLabel } = NODE_TYPES[node.type]
  const severity = SEVERITY_STYLES[node.severity]
  const left = node.x - node.w / 2
  const top = node.y - node.h / 2
  const risky = node.severity !== 'info'
  const stroke = node.type === 'file' && !risky ? '#fbbf24' : risky ? severity.hex : '#3f3f46'
  const pulse = node.severity === 'critical' || node.severity === 'high' ? '#f43f5e' : '#f59e0b'
  const [method, ...rest] = node.label.split(' ')
  const isRoute = node.type === 'endpoint' && METHOD_COLORS[method]
  const chars = Math.floor((node.w - LABEL_X - 8) / (primary ? CENTER_CHAR_W : CHAR_W))

  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={`${typeLabel} ${node.label}, ${node.severity} risk${node.broken ? ', breaks' : ''}`}
      aria-pressed={selected}
      data-node={node.id}
      className="group cursor-pointer outline-none"
      style={{ opacity: dimmed ? 0.25 : 1, transition: 'opacity 150ms' }}
      onClick={() => onSelect(node.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect(node.id)
        }
      }}
      onPointerEnter={() => onHover(node.id)}
      onPointerLeave={() => onHover(null)}
      onFocus={() => onHover(node.id)}
      onBlur={() => onHover(null)}
    >
      <title>{`${node.path ?? node.label}\n${typeLabel} · ${node.severity} risk`}</title>
      {primary && (
        <>
          <rect className="pulse-ring" x={left} y={top} width={node.w} height={node.h} rx={14} fill="none" stroke={pulse} strokeWidth={2} />
          <rect className="pulse-ring" style={{ animationDelay: '1.1s' }} x={left} y={top} width={node.w} height={node.h} rx={14} fill="none" stroke={pulse} strokeWidth={1.5} />
          <rect x={left - 4} y={top - 4} width={node.w + 8} height={node.h + 8} rx={17} fill={pulse} opacity={0.14} />
        </>
      )}
      {selected && <rect x={left - 4} y={top - 4} width={node.w + 8} height={node.h + 8} rx={15} fill="none" stroke="#a5b4fc" strokeWidth={1.75} />}
      <rect x={left} y={top} width={node.w} height={node.h} rx={primary ? 13 : 10} fill={primary ? '#1c1115' : '#121316'} stroke={stroke} strokeOpacity={primary ? 1 : 0.55} strokeWidth={primary ? 1.6 : 1} />
      <rect x={left} y={top} width={node.w} height={node.h} rx={primary ? 13 : 10} className="fill-white opacity-0 transition-opacity group-hover:opacity-[0.045] group-focus-visible:opacity-[0.07]" />
      <Icon x={left + 10} y={node.y - 7.5} width={15} height={15} color={risky ? severity.hex : '#a1a1aa'} strokeWidth={1.9} />
      <text x={left + LABEL_X} y={node.y - 3} fontSize={primary ? 12.5 : 11} fontWeight={primary ? 600 : 500} fill="#f4f4f5" className="font-mono">
        {isRoute ? (
          <>
            <tspan fill={METHOD_COLORS[method]} fontSize={9.5} fontWeight={700}>
              {method}{' '}
            </tspan>
            <tspan textDecoration={node.removed ? 'line-through' : undefined}>{truncateMiddle(rest.join(' '), chars - Math.ceil(method.length * 0.9))}</tspan>
          </>
        ) : (
          truncate(node.label, chars)
        )}
      </text>
      <text x={left + LABEL_X} y={node.y + 12} fontSize={9.5} fill="#71717a">
        {truncateMiddle(node.removed ? `removed · ${node.sublabel}` : node.sublabel ?? typeLabel, Math.floor((node.w - LABEL_X - 8) / SUB_CHAR_W))}
      </text>
      {node.broken && (
        <g transform={`translate(${left + node.w - 8}, ${top})`}>
          <circle r={7} fill="#0e0f11" />
          <circle r={5.5} fill={severity.hex} />
          <path d="M-2,-2 L2,2 M2,-2 L-2,2" stroke="#fff" strokeWidth={1.5} strokeLinecap="round" />
        </g>
      )}
    </g>
  )
}

export default function DependencyGraph({ graph, selectedId, onSelect, inspector }) {
  const container = useRef(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  // Lay out for the container's shape, bucketed so small resizes do not reshuffle nodes.
  const aspect = size.height ? Math.min(2.4, Math.max(0.7, Math.round((size.width / size.height) * 4) / 4)) : 1.6
  const layout = useMemo(() => layoutGraph(graph, aspect), [graph, aspect])
  const [view, setView] = useState({ k: 1, x: 0, y: 0 })
  const [hover, setHover] = useState(null)
  const drag = useRef(null)
  const moved = useRef(false)
  const legend = useRef(null)

  useLayoutEffect(() => {
    const element = container.current
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const fit = useCallback(() => {
    if (!size.width || !size.height) return
    const { bounds } = layout
    const pad = 20
    // The legend floats over the bottom of the canvas, so fit the graph above it.
    const height = size.height - pad - (legend.current.offsetHeight + 14)
    const k = Math.max(MIN_ZOOM, Math.min(1.15, (size.width - pad * 2) / bounds.w, height / bounds.h))
    setView({ k, x: size.width / 2 - (bounds.x + bounds.w / 2) * k, y: pad + height / 2 - (bounds.y + bounds.h / 2) * k })
  }, [layout, size.width, size.height])

  useLayoutEffect(() => fit(), [fit])

  const zoomAt = useCallback((factor, cx_, cy_) => {
    setView((v) => {
      const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.k * factor))
      return { k, x: cx_ - ((cx_ - v.x) / v.k) * k, y: cy_ - ((cy_ - v.y) / v.k) * k }
    })
  }, [])

  // Ctrl/⌘ + wheel (and trackpad pinch) zooms; a plain wheel still scrolls the page.
  useEffect(() => {
    const element = container.current
    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const rect = element.getBoundingClientRect()
      zoomAt(Math.exp(-e.deltaY * 0.004), e.clientX - rect.left, e.clientY - rect.top)
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  // Keep the selected node clear of the inspector drawer and the legend.
  useEffect(() => {
    if (!selectedId || !size.width) return
    const node = layout.nodes.find((n) => n.id === selectedId)
    if (!node) return
    const drawer = size.width >= 560 ? 308 : 0
    const floor = size.height - legend.current.offsetHeight - 8
    setView((v) => {
      const screenX = node.x * v.k + v.x
      const screenY = node.y * v.k + v.y
      const marginX = (node.w / 2) * v.k + 12
      const marginY = (node.h / 2) * v.k + 12
      const x = v.x + (screenX > size.width - drawer - marginX ? size.width - drawer - marginX - screenX : screenX < marginX ? marginX - screenX : 0)
      const y = v.y + (screenY > floor - marginY ? floor - marginY - screenY : screenY < marginY ? marginY - screenY : 0)
      return x === v.x && y === v.y ? v : { ...v, x, y }
    })
  }, [selectedId, layout, size.width, size.height])

  const focus = hover ?? selectedId
  const neighbours = useMemo(() => {
    if (!focus) return null
    const set = new Set([focus])
    for (const e of graph.edges) {
      if (e.from === focus) set.add(e.to)
      if (e.to === focus) set.add(e.from)
    }
    return set
  }, [focus, graph])

  return (
    <div
      ref={container}
      className="graph-dots relative h-full w-full touch-none overflow-hidden select-none"
      onPointerDown={(e) => {
        if (e.button !== 0 || e.target.closest('[data-overlay]')) return
        drag.current = { x: e.clientX, y: e.clientY, view }
        moved.current = false
      }}
      onPointerMove={(e) => {
        if (!drag.current) return
        const dx = e.clientX - drag.current.x
        const dy = e.clientY - drag.current.y
        if (!moved.current && Math.hypot(dx, dy) < 4) return
        if (!moved.current) e.currentTarget.setPointerCapture(e.pointerId)
        moved.current = true
        setView({ ...drag.current.view, x: drag.current.view.x + dx, y: drag.current.view.y + dy })
      }}
      onPointerUp={(e) => {
        if (drag.current && !moved.current && !e.target.closest('[data-node]') && !e.target.closest('[data-overlay]')) onSelect(null)
        drag.current = null
      }}
      onPointerCancel={() => (drag.current = null)}
    >
      {!layout.nodes.length && (
        <EmptyState icon={Waypoints} title="Nothing to graph yet">
          Paste a diff or pick a preset, then run the analysis.
        </EmptyState>
      )}
      <svg width="100%" height="100%" role="group" aria-label="Dependency graph" className={cx(drag.current && moved.current && 'cursor-grabbing')}>
        <defs>
          {[
            ['arrow', '#52525b'],
            ['arrow-broken', '#f43f5e'],
            ['arrow-focus', '#a5b4fc'],
          ].map(([id, color]) => (
            <marker key={id} id={id} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0.8 L7,4 L0,7.2 Z" fill={color} />
            </marker>
          ))}
        </defs>
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {layout.samePr.map((e) => (
            <path key={e.id} d={e.path} fill="none" stroke="#3f3f46" strokeWidth={1} strokeDasharray="2 5" opacity={focus ? 0.25 : 0.8}>
              <title>Changed in the same diff</title>
            </path>
          ))}
          {[...layout.edges]
            .sort((a, b) => Number(a.broken) - Number(b.broken))
            .map((e) => {
              const active = focus && (e.from === focus || e.to === focus)
              const color = e.broken ? '#f43f5e' : active ? '#a5b4fc' : '#52525b'
              return (
                <path
                  key={e.id}
                  d={e.path}
                  fill="none"
                  stroke={color}
                  strokeWidth={active ? 1.9 : e.broken ? 1.4 : 1}
                  opacity={focus ? (active ? 1 : 0.12) : e.broken ? 0.75 : 0.7}
                  className={e.broken ? 'edge-flow' : undefined}
                  markerEnd={`url(#${e.broken ? 'arrow-broken' : active ? 'arrow-focus' : 'arrow'})`}
                  style={{ transition: 'opacity 150ms' }}
                >
                  <title>{`${e.label}${e.broken ? ' (breaks)' : ''}`}</title>
                </path>
              )
            })}
          {layout.nodes.map((node) => (
            <Node key={node.id} node={node} primary={node.id === graph.primary} selected={node.id === selectedId} dimmed={neighbours && !neighbours.has(node.id)} onSelect={onSelect} onHover={setHover} />
          ))}
        </g>
      </svg>

      <div ref={legend} data-overlay className="pointer-events-none absolute bottom-2 left-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line bg-canvas/85 px-2.5 py-1.5 text-[10px] text-zinc-500 backdrop-blur">
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-rose-500 ring-2 ring-rose-500/30" /> riskiest change
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-px w-4 border-t border-dashed border-rose-500" /> breaks
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-px w-4 bg-zinc-600" /> depends
        </span>
        <span className="hidden sm:inline">drag to pan · ctrl+scroll to zoom</span>
      </div>

      <div data-overlay className="absolute top-2 left-2 flex overflow-hidden rounded-lg border border-line bg-canvas/85 backdrop-blur">
        {[
          { label: 'Zoom in', icon: Plus, action: () => zoomAt(1.25, size.width / 2, size.height / 2) },
          { label: 'Zoom out', icon: Minus, action: () => zoomAt(0.8, size.width / 2, size.height / 2) },
          { label: 'Fit to view', icon: Maximize2, action: fit },
        ].map(({ label, icon: Icon, action }) => (
          <button key={label} type="button" onClick={action} title={label} aria-label={label} className="p-1.5 text-zinc-500 transition-colors hover:bg-white/8 hover:text-zinc-100">
            <Icon className="size-3.5" />
          </button>
        ))}
      </div>

      {inspector && (
        <div data-overlay className="absolute top-2 right-2 bottom-2 z-10 w-[min(300px,calc(100%-1rem))] touch-auto select-text">
          {inspector}
        </div>
      )}
    </div>
  )
}
