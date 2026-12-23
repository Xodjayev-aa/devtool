import { importChains } from './chains.js'
import { parseDiff } from './diff.js'
import { analyzeFile, applyMounts, detectFindings } from './detect.js'
import { groupServices, parseContext, resolveImpact, routeIndex } from './impact.js'
import { buildGraph } from './graph.js'
import { buildPrComment } from './prComment.js'
import { buildFixes } from './remediation.js'
import { scoreRisk } from './score.js'
import { SEVERITY_RANK } from './severity.js'
import { buildTests } from './testgen.js'

const INVENTORY = {
  imports: (s) => s.imports.map((i) => ({ name: i.source, ...i })),
  functions: (s) => s.functions,
  routes: (s) => s.routes.map((r) => ({ ...r, name: r.key })),
  env: (s) => s.env,
  database: (s) => s.db.map((d) => ({ ...d, name: `${d.table}.${d.op}` })),
}

/** What the parser found, with each symbol marked added, removed, modified or unchanged. */
function inventory(analyses) {
  return Object.fromEntries(
    Object.entries(INVENTORY).map(([kind, pick]) => {
      const items = []
      for (const analysis of analyses) {
        const before = new Map(pick(analysis.old).map((s) => [s.name, s]))
        const after = new Map(pick(analysis.next).map((s) => [s.name, s]))
        for (const name of new Set([...before.keys(), ...after.keys()])) {
          const symbol = after.get(name) ?? before.get(name)
          const fresh = analysis.file.status === 'added'
          const status = !after.has(name) ? 'removed'
            : fresh || (!before.has(name) && analysis.file.status !== 'snippet') ? 'added'
              : after.get(name).changed || before.get(name)?.changed ? 'modified' : 'unchanged'
          items.push({ name, file: analysis.file.path, line: symbol.line, status })
        }
      }
      return [kind, items]
    }),
  )
}

/** Route keys normalise params to `:param` for matching; show the real names. */
function relabel(value, pairs) {
  if (typeof value === 'string') return pairs.reduce((s, [from, to]) => (s.includes(from) ? s.split(from).join(to) : s), value)
  if (Array.isArray(value)) return value.map((v) => relabel(v, pairs))
  if (value && Object.getPrototypeOf(value) === Object.prototype) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, relabel(v, pairs)]))
  return value
}

export function analyze(diffText, contextText = '') {
  const started = performance.now()
  const { files, isDiff, skipped } = parseDiff(diffText)
  const analyses = files.map(analyzeFile)
  const context = parseContext(contextText)
  applyMounts(analyses, context)

  const { findings, operations } = detectFindings(analyses, context)
  findings.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || Number(b.breaking) - Number(a.breaking))
  findings.forEach((f, i) => (f.id = `${f.rule}-${i + 1}`))

  const routes = routeIndex(analyses)
  const consumers = resolveImpact({ context, findings, analyses, routes })
  const byId = new Map(findings.map((f) => [f.id, f]))
  for (const consumer of consumers) {
    for (const reason of consumer.reasons) if (reason.broken && reason.findingId) byId.get(reason.findingId).breaking = true
  }

  const stats = {
    files: files.length,
    generated: analyses.filter((a) => a.isGenerated).length,
    additions: files.reduce((n, f) => n + f.additions, 0),
    deletions: files.reduce((n, f) => n + f.deletions, 0),
    contextFiles: context.length,
    breaking: findings.filter((f) => f.breaking).length,
    consumers: consumers.length,
    broken: consumers.filter((c) => c.broken).length,
  }
  const score = scoreRisk({ findings, consumers, analyses })
  const graph = buildGraph({ analyses, findings, consumers, routes })
  const fixes = buildFixes({ findings, consumers, analyses })
  const tests = buildTests({ analyses, findings, consumers, context, routes })
  const comment = buildPrComment({ score, stats, findings, consumers, fixes, tests })

  const labels = [...routes.values()]
    .map((r) => [r.key, `${r.method} ${r.path}`])
    .filter(([key, label]) => key.includes(':param') && key !== label)
    .sort((a, b) => b[0].length - a[0].length)

  const result = {
    isDiff,
    files: files.map(({ path, oldPath, status, language, additions, deletions }) => ({ path, oldPath, status, language, additions, deletions })),
    skipped,
    inventory: inventory(analyses),
    chains: importChains(analyses, context, findings),
    findings,
    operations,
    consumers,
    services: groupServices(consumers),
    stats,
    score,
    graph,
    fixes,
    tests,
    comment,
  }
  return { ...relabel(result, labels), durationMs: performance.now() - started }
}
