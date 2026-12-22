// Text metrics for the graph's monospace labels, used to size each box to its content.
export const CHAR_W = 6.65
export const CENTER_CHAR_W = 7.55
export const SUB_CHAR_W = 5
export const LABEL_X = 33
const PAD_RIGHT = 12

const TYPE_ORDER = { endpoint: 0, component: 1, client: 2, table: 3, service: 4, env: 5, config: 6, package: 7, file: 8 }
const RADII = [0, 200, 340, 470, 590]

const clamp = (value, min, max) => Math.min(max, Math.max(min, Math.ceil(value)))

export function sizeOf(node, primary) {
  if (node.id === primary) return { w: clamp(LABEL_X + node.label.length * CENTER_CHAR_W + PAD_RIGHT, 184, 236), h: 54 }
  // The HTTP method of a route is set smaller than the path.
  const method = node.type === 'endpoint' ? node.label.indexOf(' ') : -1
  const width = method > 0 ? method * 5.9 + (node.label.length - method) * CHAR_W : node.label.length * CHAR_W
  const sublabel = (node.removed ? `removed · ${node.sublabel}` : node.sublabel ?? '').length * SUB_CHAR_W
  return { w: clamp(LABEL_X + Math.max(width, sublabel) + PAD_RIGHT, 136, 236), h: 42 }
}

/** Breadth-first spanning tree from the primary node; other changed files hang off it. */
function spanningTree({ nodes, edges, primary }) {
  const out = new Map(nodes.map((n) => [n.id, []]))
  const any = new Map(nodes.map((n) => [n.id, []]))
  for (const e of edges) {
    out.get(e.from).push(e.to)
    any.get(e.from).push(e.to)
    any.get(e.to).push(e.from)
  }
  const children = new Map(nodes.map((n) => [n.id, []]))
  const depth = new Map([[primary, 0]])
  const samePr = []
  const queue = [primary]
  const attach = (parent, child) => {
    depth.set(child, depth.get(parent) + 1)
    children.get(parent).push(child)
    queue.push(child)
  }
  const drain = () => {
    while (queue.length) {
      const current = queue.shift()
      for (const next of out.get(current)) if (!depth.has(next)) attach(current, next)
    }
  }
  // Endpoints and tables of the primary file first, then the rest of the change set.
  for (const next of out.get(primary)) if (!depth.has(next) && !next.startsWith('file:')) attach(primary, next)
  for (const node of nodes) {
    if (node.type === 'file' && !depth.has(node.id)) {
      attach(primary, node.id)
      samePr.push({ id: `pr:${node.id}`, from: primary, to: node.id })
    }
  }
  drain()
  for (const node of nodes) {
    if (depth.has(node.id)) continue
    const parent = any.get(node.id).find((id) => depth.has(id)) ?? primary
    attach(parent, node.id)
    drain()
  }
  return { children, depth, samePr }
}

/** Push overlapping boxes apart. A higher `aspect` favours sideways moves, giving a wider layout. */
function separate(placed, primary, iterations, aspect) {
  const gapX = 26
  const gapY = 22
  for (let iteration = 0; iteration < iterations; iteration++) {
    let moved = false
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i]
        const b = placed[j]
        const overlapX = (a.w + b.w) / 2 + gapX - Math.abs(a.x - b.x)
        const overlapY = (a.h + b.h) / 2 + gapY - Math.abs(a.y - b.y)
        if (overlapX <= 0 || overlapY <= 0) continue
        moved = true
        const vertical = overlapY * aspect <= overlapX
        const delta = (vertical ? overlapY : overlapX) / 2 + 0.5
        const sign = vertical ? Math.sign(b.y - a.y) || 1 : Math.sign(b.x - a.x) || 1
        const key = vertical ? 'y' : 'x'
        // The primary node never moves.
        if (a.id === primary) b[key] += sign * delta * 2
        else if (b.id === primary) a[key] -= sign * delta * 2
        else {
          a[key] -= sign * delta
          b[key] += sign * delta
        }
      }
    }
    if (!moved) break
  }
}

/** Point where the segment from the centre of `box` towards `toward` leaves the box. */
function clip(box, toward, pad = 3) {
  const dx = toward.x - box.x
  const dy = toward.y - box.y
  if (!dx && !dy) return { x: box.x, y: box.y }
  const scale = Math.min((box.w / 2 + pad) / Math.abs(dx || 1e-6), (box.h / 2 + pad) / Math.abs(dy || 1e-6))
  return { x: box.x + dx * scale, y: box.y + dy * scale }
}

export function edgePath(a, b, bend) {
  const mx = (a.x + b.x) / 2
  const my = (a.y + b.y) / 2
  const dx = b.x - a.x
  const dy = b.y - a.y
  const control = { x: mx - dy * bend, y: my + dx * bend }
  const start = clip(a, control)
  const end = clip(b, control, 6)
  return `M${start.x.toFixed(1)},${start.y.toFixed(1)} Q${control.x.toFixed(1)},${control.y.toFixed(1)} ${end.x.toFixed(1)},${end.y.toFixed(1)}`
}

export function layoutGraph(graph, aspect = 1.6) {
  const { nodes, edges, primary } = graph
  if (!nodes.length) return { nodes: [], edges: [], samePr: [], bounds: { x: 0, y: 0, w: 1, h: 1 } }
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const { children, depth, samePr } = spanningTree(graph)

  const leaves = new Map()
  const countLeaves = (id) => {
    const kids = children.get(id)
    const total = kids.length ? kids.reduce((sum, child) => sum + countLeaves(child), 0) : 1
    leaves.set(id, total)
    return total
  }
  countLeaves(primary)

  const rank = (id) => {
    const node = byId.get(id)
    return TYPE_ORDER[node.type] * 10 + (node.broken ? 0 : 1)
  }
  const angle = new Map()
  const place = (id, from, to) => {
    const kids = [...children.get(id)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    const total = kids.reduce((sum, child) => sum + leaves.get(child), 0)
    let cursor = from
    for (const child of kids) {
      const span = ((to - from) * leaves.get(child)) / total
      angle.set(child, cursor + span / 2)
      place(child, cursor, cursor + span)
      cursor += span
    }
  }
  place(primary, -Math.PI * 0.9, Math.PI * 1.1)

  const placed = nodes.map((node) => {
    const level = depth.get(node.id) ?? 1
    const radius = RADII[Math.min(level, RADII.length - 1)]
    const theta = angle.get(node.id) ?? 0
    return { ...node, ...sizeOf(node, primary), x: Math.cos(theta) * radius * aspect * 0.85, y: Math.sin(theta) * radius * 0.75 }
  })
  // Compact: draw everything towards the centre and let the separation pass hold it open.
  for (let step = 0; step < 60; step++) {
    for (const node of placed) {
      if (node.id === primary) continue
      node.x *= 0.975
      node.y *= 0.975
    }
    separate(placed, primary, 3, aspect * 1.25)
  }
  separate(placed, primary, 300, aspect * 1.25)
  const positions = new Map(placed.map((n) => [n.id, n]))

  const both = new Set(edges.map((e) => `${e.from}>${e.to}`))
  const routed = edges.map((e) => ({ ...e, path: edgePath(positions.get(e.from), positions.get(e.to), both.has(`${e.to}>${e.from}`) ? 0.16 : 0.07) }))
  const virtual = samePr
    .filter((e) => !both.has(`${e.from}>${e.to}`) && !both.has(`${e.to}>${e.from}`))
    .map((e) => ({ ...e, path: edgePath(positions.get(e.from), positions.get(e.to), 0.03) }))

  const minX = Math.min(...placed.map((n) => n.x - n.w / 2))
  const maxX = Math.max(...placed.map((n) => n.x + n.w / 2))
  const minY = Math.min(...placed.map((n) => n.y - n.h / 2))
  const maxY = Math.max(...placed.map((n) => n.y + n.h / 2))
  return { nodes: placed, edges: routed, samePr: virtual, bounds: { x: minX, y: minY, w: maxX - minX, h: maxY - minY } }
}
