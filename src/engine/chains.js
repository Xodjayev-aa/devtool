import { importResolvesTo } from './lex.js'
import { SEVERITY_RANK, maxSeverity } from './severity.js'

const MAX_DEPTH = 6
const MAX_CHAINS = 30

/** The last path segment a module or specifier is known by: `./auth/index.js` → `auth`. */
const stem = (path) => path.replace(/\.(m|c)?[jt]sx?$|\.py$/, '').replace(/\/index$/, '').split('/').pop()

/**
 * The routes a change travels: a changed file, then the files that import it, and so on.
 * Only imports that are visible in the diff hunks or in the repo context can be followed.
 */
export function importChains(analyses, context, findings) {
  const modules = new Map()
  for (const source of context) modules.set(source.path, { imports: source.symbols.imports, changed: false })
  const changed = analyses.filter((a) => !a.isGenerated)
  for (const { file, next } of changed) {
    modules.set(file.path, { imports: [...next.imports, ...(modules.get(file.path)?.imports ?? [])], changed: true })
  }

  const byStem = new Map()
  for (const path of modules.keys()) {
    const key = stem(path)
    byStem.set(key, [...(byStem.get(key) ?? []), path])
  }
  const importers = new Map()
  for (const [path, { imports }] of modules) {
    for (const { source } of imports) {
      for (const target of byStem.get(stem(source)) ?? []) {
        if (target === path || !importResolvesTo(source, path, target)) continue
        if (!importers.has(target)) importers.set(target, new Set())
        importers.get(target).add(path)
      }
    }
  }

  const severityOf = (path) => maxSeverity(findings.filter((f) => f.file === path && f.category !== 'hygiene').map((f) => f.severity))
  // Start at the riskiest changes so they survive the cap.
  const origins = changed
    .map(({ file }) => ({ path: file.path, severity: severityOf(file.path) }))
    .filter((o) => importers.has(o.path))
    .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.path.localeCompare(b.path))

  const chains = []
  const covered = new Set()
  const walk = (trail, severity) => {
    if (chains.length >= MAX_CHAINS) return
    const next = [...(importers.get(trail.at(-1)) ?? [])].filter((path) => !trail.includes(path)).sort()
    if (next.length && trail.length < MAX_DEPTH) {
      for (const path of next) walk([...trail, path], severity)
      return
    }
    // A chain that only repeats the tail of a longer one says nothing new.
    const key = trail.join('>')
    if (trail.length < 2 || covered.has(key)) return
    for (let i = 0; i < trail.length - 1; i++) covered.add(trail.slice(i).join('>'))
    chains.push({ files: trail.map((path) => ({ path, changed: modules.get(path).changed })), severity })
  }
  for (const origin of origins) walk([origin.path], origin.severity)
  return chains
}
