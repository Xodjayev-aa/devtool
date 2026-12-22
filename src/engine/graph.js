import { basename, dirname, importResolvesTo, tableKey } from './lex.js'
import { SEVERITY_RANK, maxSeverity } from './severity.js'

const CROWDED = 40

const fromFinding = (f) => ({ findingId: f.id, severity: f.severity, broken: f.breaking, file: f.file, line: f.line, text: f.title, detail: f.detail })

/**
 * Nodes: changed files, endpoints, tables, env vars, packages and downstream
 * consumers. Edges point in the direction the breakage travels.
 */
export function buildGraph({ analyses, findings, consumers, routes }) {
  const nodes = new Map()
  const edges = new Map()
  const node = (id, data) => {
    if (!nodes.has(id)) nodes.set(id, { id, reasons: [], ...data })
    return nodes.get(id)
  }
  const edge = (from, to, label, broken = false) => {
    if (from === to || !nodes.has(from) || !nodes.has(to)) return
    const id = `${from}>${to}`
    if (edges.has(id)) edges.get(id).broken ||= broken
    else edges.set(id, { id, from, to, label, broken })
  }
  const fileId = (path) => `file:${path}`
  const routeId = (key) => `route:${key}`
  const tableId = (name) => `table:${tableKey(name)}`

  for (const { file, isGenerated } of analyses) {
    if (isGenerated) continue
    node(fileId(file.path), {
      type: 'file', label: basename(file.path), sublabel: dirname(file.path) || 'repository root', path: file.path,
      status: file.status, additions: file.additions, deletions: file.deletions,
    })
  }

  const routeNode = (key) => {
    const route = routes.get(key)
    const path = route?.path ?? key.slice(key.indexOf(' ') + 1)
    const n = node(routeId(key), {
      type: 'endpoint', label: `${key.slice(0, key.indexOf(' '))} ${path}`, sublabel: route ? basename(route.file) : 'endpoint',
      path: route?.file, line: route?.line, removed: route?.removed,
    })
    if (route) edge(fileId(route.file), n.id, route.removed ? 'removes' : 'serves')
    return n
  }
  for (const route of routes.values()) {
    const consumed = consumers.some((c) => c.reasons.some((r) => r.via.type === 'route' && r.via.key === route.key))
    const reported = findings.some((f) => f.subject.type === 'route' && f.subject.key === route.key)
    if (consumed || reported || route.touched) routeNode(route.key)
  }

  const tableNode = (name, data = {}) => {
    const n = node(tableId(name), { type: 'table', label: name, sublabel: 'database table', ...data })
    if (name.length > n.label.length) n.label = name // prefer the plural SQL name over the ORM model
    return n
  }
  for (const finding of findings) {
    if (finding.subject.type !== 'table' || !finding.subject.table) continue
    const table = tableNode(finding.subject.table, { path: finding.file, line: finding.line })
    edge(fileId(finding.file), table.id, finding.meta.op ? 'migrates' : 'queries', finding.breaking)
    for (const also of finding.meta.op?.alsoIn ?? []) edge(fileId(also.file), table.id, 'migrates', finding.breaking)
  }
  for (const analysis of analyses) {
    for (const access of analysis.next.db) {
      if (!analysis.file.path || analysis.isTest) continue
      const table = tableNode(access.table, { path: analysis.file.path, line: access.line })
      edge(fileId(analysis.file.path), table.id, access.kind === 'read' ? 'reads' : 'writes')
    }
  }
  const schemaTables = new Set(findings.filter((f) => f.meta.op?.table).map((f) => tableKey(f.meta.op.table)))
  for (const analysis of analyses) {
    for (const access of analysis.next.db) {
      if (access.route && schemaTables.has(tableKey(access.table)) && nodes.has(routeId(access.route))) edge(tableId(access.table), routeId(access.route), 'backs')
    }
  }

  for (const finding of findings) {
    if (finding.subject.type === 'env' && finding.severity !== 'info') {
      const name = finding.subject.name
      const env = node(`env:${name}`, { type: 'env', label: name, sublabel: finding.meta.from && finding.meta.from !== name ? `replaces ${finding.meta.from}` : 'environment variable', path: finding.file, line: finding.line })
      edge(fileId(finding.file), env.id, finding.rule === 'env-removed' ? 'drops' : 'requires', finding.breaking)
    }
    if (finding.subject.type === 'package' && SEVERITY_RANK[finding.severity] >= SEVERITY_RANK.medium) {
      const pkg = node(`pkg:${finding.subject.name}`, { type: 'package', label: finding.subject.name, sublabel: finding.meta.from ? `${finding.meta.from} → ${finding.meta.to ?? 'removed'}` : 'dependency', path: finding.file, line: finding.line })
      edge(fileId(finding.file), pkg.id, 'depends on', finding.breaking)
    }
  }

  // Import edges between the changed files themselves.
  for (const target of analyses) {
    for (const source of analyses) {
      if (source === target) continue
      const imports = [...target.next.imports, ...target.old.imports]
      if (imports.some((i) => importResolvesTo(i.source, target.file.path, source.file.path))) edge(fileId(source.file.path), fileId(target.file.path), 'imported by', findings.some((f) => f.rule === 'stale-import' && f.file === target.file.path))
    }
  }

  for (const consumer of consumers) {
    const n = node(`consumer:${consumer.path}`, {
      type: consumer.kind, label: basename(consumer.path), sublabel: consumer.service, path: consumer.path,
      broken: consumer.broken, severity: consumer.severity,
    })
    n.reasons = consumer.reasons.map((r) => ({ findingId: r.findingId, severity: r.severity, broken: r.broken, file: consumer.path, line: r.line, text: r.text }))
    for (const reason of consumer.reasons) {
      const { type, key } = reason.via
      let from = null
      if (type === 'route') from = routeNode(key).id
      else if (type === 'table') from = `table:${key}`
      else if (type === 'env') from = `env:${key}`
      else if (type === 'package') from = `pkg:${key}`
      else if (type === 'file' || type === 'auth') from = fileId(key)
      if (from && !nodes.has(from)) {
        // e.g. a config or app file referenced by path only
        from = analyses.length ? fileId(analyses[0].file.path) : null
      }
      const labels = { route: 'calls', table: 'queries', env: 'configures', auth: 'authenticates' }
      if (from) edge(from, n.id, labels[type] ?? 'imports', reason.broken)
    }
  }

  // Attach findings to the nodes they describe.
  for (const finding of findings) {
    if (finding.category === 'hygiene') continue
    nodes.get(fileId(finding.file))?.reasons.push(fromFinding(finding))
    const { type, key, table, name } = finding.subject
    if (type === 'route') nodes.get(routeId(key))?.reasons.push(fromFinding(finding))
    if (type === 'table' && table) nodes.get(tableId(table))?.reasons.push(fromFinding(finding))
    if (type === 'env') nodes.get(`env:${name}`)?.reasons.push(fromFinding(finding))
    if (type === 'package') nodes.get(`pkg:${name}`)?.reasons.push(fromFinding(finding))
  }
  for (const n of nodes.values()) {
    n.reasons.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])
    n.severity ??= maxSeverity(n.reasons.map((r) => r.severity))
    n.broken ??= n.reasons.some((r) => r.broken)
  }

  // The centre is the changed file responsible for the most risk and breakage.
  const downstream = (start) => {
    const seen = new Set([start])
    const queue = [start]
    let broken = 0
    while (queue.length) {
      const current = queue.shift()
      for (const e of edges.values()) {
        if (e.from !== current || seen.has(e.to) || e.to.startsWith('file:')) continue
        seen.add(e.to)
        queue.push(e.to)
        if (e.to.startsWith('consumer:') && nodes.get(e.to).broken) broken++
      }
    }
    return broken
  }
  const weight = (path) =>
    findings.filter((f) => f.file === path && f.category !== 'hygiene').reduce((sum, f) => sum + SEVERITY_RANK[f.severity] ** 2, 0) + downstream(fileId(path)) * 6
  const primary = analyses
    .filter((a) => !a.isTest && !a.isGenerated)
    .map((a) => ({ id: fileId(a.file.path), weight: weight(a.file.path) }))
    .sort((a, b) => b.weight - a.weight)[0]?.id ?? [...nodes.keys()][0] ?? null

  // On large diffs, leave out changed files that connect to nothing and carry no finding.
  let hidden = 0
  if (nodes.size > CROWDED) {
    const connected = new Set([...edges.values()].flatMap((e) => [e.from, e.to]))
    for (const n of nodes.values()) {
      if (n.type !== 'file' || n.id === primary || connected.has(n.id) || n.reasons.length) continue
      nodes.delete(n.id)
      hidden++
    }
  }

  return { nodes: [...nodes.values()], edges: [...edges.values()], primary, hidden }
}
