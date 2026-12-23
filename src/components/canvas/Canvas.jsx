import { Maximize2, Minus, Pause, Play, Plus, RotateCcw, Waypoints } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CENTER_CHAR_W, CHAR_W, edgePath, LABEL_X, layoutGraph, SUB_CHAR_W } from '../../lib/graphLayout.js'
import { NODE_TYPES } from '../../lib/nodeTypes.js'
import { useStored } from '../../lib/hooks.js'
import { cx, EmptyState, IconButton, SEVERITY_STYLES } from '../ui.jsx'

const truncate = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
const truncateMiddle = (text, max) => (text.length > max ? `${text.slice(0, Math.ceil(max / 2) - 1)}…${text.slice(-Math.floor(max / 2))}` : text)
const MIN_ZOOM = 0.15
const MAX_ZOOM = 2.5
/** Below this, labels stop being readable, so large graphs open zoomed in on the riskiest change. */
const READABLE_ZOOM = 0.62
/** Phones need a higher floor than that. */
const NARROW_ZOOM = 0.85
/** Past this many edges, moving dashes cost more than they explain. */
const ANIMATION_LIMIT = 250

function strokeFor(node, primary) {
  if (primary) return '#f43f5e'
  if (node.broken) return 'rgb(244 63 94 / 0.65)'
  if (node.severity === 'critical' || node.severity === 'high') return 'rgb(251 113 133 / 0.45)'
  if (node.severity === 'medium') return '#52525b'
  return '#27272a'
}

function Node({ node, primary, selected, dimmed, onSelect, onOpen, onHover, onPointerDown }) {
  const { icon: Icon, label: typeLabel } = NODE_TYPES[node.type]
  const severity = SEVERITY_STYLES[node.severity]
  const left = node.x - node.w / 2
  const top = node.y - node.h / 2
  const [method, ...rest] = node.label.split(' ')
  const isRoute = node.type === 'endpoint' && /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|ALL)$/.test(method)
  const chars = Math.floor((node.w - LABEL_X - 8) / (primary ? CENTER_CHAR_W : CHAR_W))

  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={`${typeLabel} ${node.label}, ${node.severity} risk${node.broken ? ', breaks' : ''}`}
      aria-pressed={selected}
      data-node={node.id}
      className="group pointer-events-auto cursor-pointer outline-none"
      style={{ opacity: dimmed ? 0.25 : 1, transition: 'opacity 150ms' }}
      onPointerDown={(e) => onPointerDown(e, node)}
      onClick={() => onSelect(node.id)}
      onDoubleClick={() => onOpen(node)}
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
      {primary && <rect x={left - 4} y={top - 4} width={node.w + 8} height={node.h + 8} rx={10} fill="none" stroke="rgb(244 63 94 / 0.25)" strokeWidth={1} />}
      {selected && <rect x={left - 4} y={top - 4} width={node.w + 8} height={node.h + 8} rx={10} fill="none" stroke="#e4e4e7" strokeWidth={1.25} />}
      <rect x={left} y={top} width={node.w} height={node.h} rx={6} fill="#09090b" stroke={strokeFor(node, primary)} strokeWidth={1} strokeDasharray={node.removed ? '4 3' : undefined} />
      <rect x={left} y={top} width={node.w} height={node.h} rx={6} className="fill-white opacity-0 group-hover:opacity-[0.04] group-focus-visible:opacity-[0.08]" />
      <Icon x={left + 11} y={node.y - 7} width={14} height={14} color={node.severity === 'info' ? '#71717a' : severity.hex} strokeWidth={1.75} />
      <text x={left + LABEL_X} y={node.y - 3} fontSize={primary ? 12.5 : 11} fontWeight={500} fill="#f4f4f5" className="font-mono">
        {isRoute ? (
          <>
            <tspan fill={method === 'DELETE' ? '#fb7185' : '#a1a1aa'} fontSize={9.5} fontWeight={700}>
              {method}{' '}
            </tspan>
            <tspan textDecoration={node.removed ? 'line-through' : undefined}>{truncateMiddle(rest.join(' '), chars - Math.ceil(method.length * 0.9))}</tspan>
          </>
        ) : (
          truncate(node.label, chars)
        )}
      </text>
      <text x={left + LABEL_X} y={node.y + 12} fontSize={9.5} fill="#71717a">
        {truncateMiddle(node.removed ? `removed · ${node.sublabel}` : (node.sublabel ?? typeLabel), Math.floor((node.w - LABEL_X - 8) / SUB_CHAR_W))}
      </text>
      {node.broken && (
        <g transform={`translate(${left + node.w - 4}, ${top})`}>
          <circle r={6} fill="#09090b" />
          <circle r={4.5} fill="#f43f5e" />
          <path d="M-1.6,-1.6 L1.6,1.6 M1.6,-1.6 L-1.6,1.6" stroke="#fff" strokeWidth={1.3} strokeLinecap="round" />
        </g>
      )}
    </g>
  )
}

function Edge({ edge, active, faded, animate }) {
  const color = edge.broken ? '#f43f5e' : active ? '#e4e4e7' : '#3f3f46'
  return (
    <path d={edge.path} fill="none" stroke={color} strokeOpacity={faded ? 0.1 : edge.broken && !active ? 0.45 : 1} strokeWidth={1} strokeDasharray={edge.broken && !animate ? '5 4' : undefined} markerEnd={faded ? undefined : `url(#arrow-${edge.broken ? 'broken' : active ? 'focus' : 'plain'})`}>
      <title>{`${edge.label}${edge.broken ? ' (breaks)' : ''}`}</title>
    </path>
  )
}

const LAYER = 'absolute inset-0 h-full w-full'

export default function Canvas({ graph, selectedId, onSelect, onOpen }) {
  const container = useRef(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  // Lay out for the container's shape, bucketed so small resizes do not reshuffle nodes.
  // Once someone has dragged a node the shape is pinned, so their arrangement survives.
  const [pinned, setPinned] = useState(null)
  const aspect = pinned ?? (size.height ? Math.min(2.4, Math.max(0.7, Math.round((size.width / size.height) * 4) / 4)) : 1.6)
  const layout = useMemo(() => layoutGraph(graph, aspect), [graph, aspect])
  const [view, setView] = useState({ k: 1, x: 0, y: 0 })
  const [moved, setMoved] = useState(() => new Map())
  const [hover, setHover] = useState(null)
  const [flow, setFlow] = useStored('flow', !matchMedia('(prefers-reduced-motion: reduce)').matches)
  const drag = useRef(null)
  const didDrag = useRef(false)
  // 'auto' and 'fit' re-frame on resize; after a manual pan or zoom the view is left alone.
  const framing = useRef('auto')
  const lastSize = useRef(size)
  const animate = flow && graph.edges.length <= ANIMATION_LIMIT

  useLayoutEffect(() => {
    const element = container.current
    // A hidden canvas measures 0×0. Ignoring that keeps the view intact across tab switches.
    const observer = new ResizeObserver(([{ contentRect }]) => contentRect.width && contentRect.height && setSize({ width: contentRect.width, height: contentRect.height }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const nodes = useMemo(() => layout.nodes.map((n) => (moved.has(n.id) ? { ...n, ...moved.get(n.id) } : n)), [layout, moved])
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])
  const routed = useCallback(
    (edges) => (moved.size ? edges.map((e) => (moved.has(e.from) || moved.has(e.to) ? { ...e, path: edgePath(byId.get(e.from), byId.get(e.to), e.bend) } : e)) : edges),
    [byId, moved],
  )

  const frame = useCallback(
    (minimum) => {
      if (!size.width || !size.height || !layout.nodes.length) return
      const { bounds } = layout
      // Keep clear of the toolbar on the left and the legend along the bottom.
      const inset = { left: 44, right: 16, top: 36, bottom: 40 }
      const width = size.width - inset.left - inset.right
      const height = size.height - inset.top - inset.bottom
      const fitted = Math.min(1.1, width / bounds.w, height / bounds.h)
      const k = Math.max(minimum, fitted)
      const primary = layout.nodes.find((n) => n.id === graph.primary)
      // When everything cannot fit legibly, start on the riskiest change instead.
      const center = k > fitted && primary ? { x: primary.x, y: primary.y } : { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 }
      setView({ k, x: inset.left + width / 2 - center.x * k, y: inset.top + height / 2 - center.y * k })
    },
    [layout, size.width, size.height, graph.primary],
  )

  useLayoutEffect(() => {
    const previous = lastSize.current
    lastSize.current = size
    if (framing.current === 'manual') setView((v) => ({ ...v, x: v.x + (size.width - previous.width) / 2, y: v.y + (size.height - previous.height) / 2 }))
    else frame(framing.current === 'fit' ? MIN_ZOOM : size.width < 600 ? NARROW_ZOOM : READABLE_ZOOM)
  }, [frame])

  const fit = () => {
    framing.current = 'fit'
    frame(MIN_ZOOM)
  }
  const pan = useCallback((dx, dy) => {
    framing.current = 'manual'
    setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }))
  }, [])
  const resetNodes = () => {
    setMoved(new Map())
    setPinned(null)
  }

  const zoomAt = useCallback((factor, cx_ = size.width / 2, cy_ = size.height / 2) => {
    framing.current = 'manual'
    setView((v) => {
      const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.k * factor))
      return { k, x: cx_ - ((cx_ - v.x) / v.k) * k, y: cy_ - ((cy_ - v.y) / v.k) * k }
    })
  }, [size.width, size.height])

  // Pinch or ⌘/Ctrl + wheel zooms, a plain wheel or two-finger swipe pans.
  useEffect(() => {
    const element = container.current
    const onWheel = (e) => {
      e.preventDefault()
      const rect = element.getBoundingClientRect()
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.004), e.clientX - rect.left, e.clientY - rect.top)
      else pan(-(e.shiftKey ? e.deltaY : e.deltaX), e.shiftKey ? 0 : -e.deltaY)
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [zoomAt, pan])

  // Bring a node selected from elsewhere into view.
  useEffect(() => {
    if (!selectedId || !size.width) return
    const node = byId.get(selectedId)
    if (!node) return
    setView((v) => {
      const screenX = node.x * v.k + v.x
      const screenY = node.y * v.k + v.y
      const marginX = (node.w / 2) * v.k + 16
      const marginY = (node.h / 2) * v.k + 16
      const inside = screenX >= marginX && screenX <= size.width - marginX && screenY >= marginY && screenY <= size.height - marginY
      return inside ? v : { ...v, x: size.width / 2 - node.x * v.k, y: size.height / 2 - node.y * v.k }
    })
  }, [selectedId, layout, size.width, size.height])

  const focus = hover ?? selectedId
  const neighbours = useMemo(() => {
    if (!focus || !byId.has(focus)) return null
    const set = new Set([focus])
    for (const e of graph.edges) {
      if (e.from === focus) set.add(e.to)
      if (e.to === focus) set.add(e.from)
    }
    return set
  }, [focus, graph, byId])

  const transform = `translate(${view.x},${view.y}) scale(${view.k})`
  const samePr = routed(layout.samePr)
  // Broken edges are drawn last so they stay on top.
  const edges = routed(layout.edges).toSorted((a, b) => Number(a.broken) - Number(b.broken))
  const isActive = (e) => !!focus && (e.from === focus || e.to === focus)
  const isFaded = (e) => !!focus && byId.has(focus) && !isActive(e)

  const startDrag = (event, node) => {
    if (event.button !== 0) return
    event.stopPropagation()
    didDrag.current = false
    drag.current = { kind: 'node', id: node.id, x: event.clientX, y: event.clientY, from: { x: node.x, y: node.y } }
  }

  const onPointerMove = (event) => {
    const active = drag.current
    if (!active) return
    const dx = event.clientX - active.x
    const dy = event.clientY - active.y
    if (!didDrag.current && Math.hypot(dx, dy) < 4) return
    if (!didDrag.current) container.current.setPointerCapture(event.pointerId)
    didDrag.current = true
    framing.current = 'manual'
    if (active.kind === 'node') {
      setPinned((value) => value ?? aspect)
      setMoved((map) => new Map(map).set(active.id, { x: active.from.x + dx / view.k, y: active.from.y + dy / view.k }))
    } else setView({ ...active.from, x: active.from.x + dx, y: active.from.y + dy })
  }

  const onKeyDown = (event) => {
    const step = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[event.key]
    if (step) pan(...step)
    else if (event.key === '+' || event.key === '=') zoomAt(1.25)
    else if (event.key === '-') zoomAt(0.8)
    else if (event.key === '0') fit()
    else return
    event.preventDefault()
  }

  return (
    <div
      ref={container}
      data-testid="canvas"
      tabIndex={0}
      role="group"
      aria-label="Dependency graph. Arrow keys pan, plus and minus zoom, zero fits."
      className="graph-grid relative h-full w-full cursor-grab touch-none overflow-hidden select-none active:cursor-grabbing"
      style={{ backgroundSize: `${24 * view.k}px ${24 * view.k}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        if (e.button !== 0 || e.target.closest('[data-overlay]')) return
        didDrag.current = false
        drag.current = { kind: 'canvas', x: e.clientX, y: e.clientY, from: view }
      }}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => {
        if (drag.current?.kind === 'canvas' && !didDrag.current && !e.target.closest('[data-overlay]')) onSelect(null)
        drag.current = null
      }}
      onPointerCancel={() => (drag.current = null)}
    >
      {!layout.nodes.length && (
        <EmptyState icon={Waypoints} title="Nothing to graph">
          No changed files, routes or consumers were found in this input.
        </EmptyState>
      )}
      {/* Three layers. Moving dashes get their own, or every frame would repaint the text and grid too. */}
      <svg className={LAYER}>
        <defs>
          {[
            ['plain', '#52525b'],
            ['broken', '#f43f5e'],
            ['focus', '#e4e4e7'],
          ].map(([id, color]) => (
            <marker key={id} id={`arrow-${id}`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,1 L9,5 L0,9 z" fill={color} />
            </marker>
          ))}
        </defs>
        <g transform={transform}>
          {samePr.map((e) => (
            <path key={e.id} d={e.path} fill="none" stroke="#3f3f46" strokeWidth={1} strokeDasharray="1.5 5" opacity={focus ? 0.15 : 0.9} />
          ))}
          {edges.map((e) => (
            <Edge key={e.id} edge={e} active={isActive(e)} faded={isFaded(e)} animate={animate} />
          ))}
        </g>
      </svg>
      {animate && (
        <svg className={cx(LAYER, 'pointer-events-none will-change-transform')} aria-hidden="true">
          <g transform={transform}>
            {edges.map(
              (e) => !isFaded(e) && <path key={e.id} d={e.path} fill="none" stroke={e.broken ? '#fb7185' : '#a1a1aa'} strokeWidth={e.broken ? 2 : 1.5} className="edge-flow" />,
            )}
          </g>
        </svg>
      )}
      <svg className={cx(LAYER, 'pointer-events-none')}>
        <g transform={transform}>
          {nodes.map((node) => (
            <Node
              key={node.id}
              node={node}
              primary={node.id === graph.primary}
              selected={node.id === selectedId}
              dimmed={neighbours && !neighbours.has(node.id)}
              onSelect={(id) => !didDrag.current && onSelect(id)}
              onOpen={onOpen}
              onHover={setHover}
              onPointerDown={startDrag}
            />
          ))}
        </g>
      </svg>

      <div data-overlay className="absolute top-2 left-2 flex flex-col gap-px rounded-md border bg-canvas p-0.5">
        <IconButton label="Zoom in" icon={Plus} onClick={() => zoomAt(1.25)} />
        <IconButton label="Zoom out" icon={Minus} onClick={() => zoomAt(0.8)} />
        <IconButton label="Fit to view" icon={Maximize2} onClick={fit} />
        <IconButton label={animate ? 'Pause edge animation' : 'Animate edges'} icon={animate ? Pause : Play} onClick={() => setFlow(!flow)} disabled={graph.edges.length > ANIMATION_LIMIT} />
        {moved.size > 0 && <IconButton label="Reset node positions" icon={RotateCcw} onClick={resetNodes} />}
      </div>

      <div data-overlay className="pointer-events-none absolute top-2 right-2 rounded-md border bg-canvas px-2 py-1 text-[11px] text-zinc-500 tabular-nums">
        {graph.nodes.length} nodes · {graph.edges.length} edges{graph.hidden ? ` · ${graph.hidden} unconnected hidden` : ''} · {Math.round(view.k * 100)}%
      </div>

      <div data-overlay className={cx('pointer-events-none absolute bottom-2 left-2 flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-x-3 gap-y-1 rounded-md border bg-canvas px-2 py-1 text-[11px] text-zinc-500')}>
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-[2px] border border-rose-500" /> riskiest change
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-4 border-t border-dashed border-rose-500" /> breaks
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-4 border-t border-zinc-600" /> depends
        </span>
        {size.width > 620 && size.height > 420 && <span>drag to pan · pinch or ⌘/ctrl+scroll to zoom</span>}
      </div>
    </div>
  )
}
