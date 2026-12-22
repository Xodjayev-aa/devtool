const POINTS = { critical: 14, high: 9, medium: 5, low: 2, info: 0 }

const CATEGORIES = [
  { id: 'api', label: 'Breaking API & contract changes', cap: 28 },
  { id: 'data', label: 'Database & data integrity', cap: 28 },
  { id: 'security', label: 'Security posture', cap: 22 },
  { id: 'config', label: 'Configuration & environment', cap: 10 },
  { id: 'dependency', label: 'Dependency changes', cap: 6 },
]

const SENSITIVE = /auth|session|token|login|password|payment|billing|checkout|invoice|stripe|permission|migration|schema\.prisma/i

export function levelFor(score) {
  if (score >= 75) return 'critical'
  if (score >= 50) return 'high'
  if (score >= 25) return 'moderate'
  return 'low'
}

/**
 * Additive, capped factors so every point is explainable. Finding severity
 * drives the category scores; blast radius, sensitivity, size and test
 * coverage adjust them.
 */
export function scoreRisk({ findings, consumers, analyses }) {
  const factors = []
  const push = (id, label, points, cap, detail) => {
    const rounded = Math.round(Math.min(points, cap))
    if (rounded) factors.push({ id, label, points: rounded, cap, detail })
  }

  for (const category of CATEGORIES) {
    const relevant = findings.filter((f) => f.category === category.id && f.severity !== 'info')
    const raw = relevant.reduce((sum, f) => sum + POINTS[f.severity], 0)
    push(category.id, category.label, raw, category.cap, `${relevant.length} finding${relevant.length === 1 ? '' : 's'}`)
  }

  const destructive = findings.filter((f) => ['drop-column', 'drop-table', 'truncate', 'full-delete'].includes(f.meta.op?.kind))
  push('irreversible', 'Irreversible data loss', destructive.length * 4, 10, `${destructive.length} destructive operation${destructive.length === 1 ? '' : 's'}`)

  const broken = consumers.filter((c) => c.broken).length
  const affected = consumers.length - broken
  push('impact', 'Downstream blast radius', broken * 3 + affected, 14, `${consumers.length} consumer${consumers.length === 1 ? '' : 's'}, ${broken} broken`)

  const risky = findings.some((f) => f.severity !== 'info' && f.severity !== 'low')
  const written = analyses.filter((a) => !a.isGenerated)
  const sensitive = written.filter((a) => SENSITIVE.test(a.file.path) && !a.isTest)
  if (risky && sensitive.length) push('sensitive', 'Sensitive domain touched', 4, 4, sensitive.map((a) => a.file.path.split('/').pop()).join(', '))

  const churn = written.reduce((sum, a) => sum + a.file.additions + a.file.deletions, 0)
  push('size', 'Change size', churn / 60, 4, `${churn} changed lines`)

  const snippet = analyses.every((a) => a.file.status === 'snippet')
  const source = written.filter((a) => ['js', 'python', 'sql', 'prisma'].includes(a.file.language) && !a.isTest)
  const tests = analyses.filter((a) => a.isTest)
  if (risky && source.length && !tests.length && !snippet) push('tests', 'No test changes', 4, 4, 'Source changed without tests')

  let total = factors.reduce((sum, f) => sum + f.points, 0)
  if (tests.length && source.length) {
    const credit = Math.min(5, total)
    if (credit) factors.push({ id: 'tests', label: 'Tests updated in this diff', points: -credit, cap: 5, detail: `${tests.length} test file${tests.length === 1 ? '' : 's'}` })
    total -= credit
  }

  // Capped categories must not let destructive changes read as routine.
  const critical = findings.filter((f) => f.severity === 'critical').length
  const floor = critical >= 3 ? 75 : critical >= 1 ? 50 : 0
  if (floor > total) {
    factors.push({ id: 'floor', label: 'Critical-finding floor', points: floor - total, cap: floor, detail: `${critical} critical finding${critical === 1 ? '' : 's'}: score is at least ${floor}` })
    total = floor
  }

  const value = Math.max(0, Math.min(100, total))
  return { value, level: levelFor(value), factors }
}
