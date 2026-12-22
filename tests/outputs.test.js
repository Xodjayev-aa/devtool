import { parseSync } from 'vite'
import { describe, expect, it } from 'vitest'
import { layoutGraph } from '../src/lib/graphLayout.js'
import { PRESETS } from '../src/lib/presets.js'
import { analyzePreset } from './helpers.js'

describe.each(PRESETS.map((p) => p.id))('%s: generated tests', (id) => {
  const { tests } = analyzePreset(id)

  it.each(['vitest', 'playwright'])('%s suite is valid TypeScript', (framework) => {
    const suite = tests[framework]
    expect(suite.cases.length).toBeGreaterThan(0)
    expect(parseSync(suite.path, suite.code).errors).toEqual([])
  })
})

describe('suggested fixes', () => {
  const fix = (id, needle) => analyzePreset(id).fixes.find((f) => f.title.includes(needle))

  it('keeps the old response field next to the new one', () => {
    expect(fix('auth', 'Keep `token`').code).toContain('{ /* deprecated alias */ token: accessToken, accessToken,')
  })

  it('does not enforce NOT NULL in the same release that adds a column', () => {
    const statements = fix('schema', 'as nullable').code.split('\n').filter((l) => !l.startsWith('--'))
    expect(statements.join('\n')).toContain('ADD COLUMN tenant_id uuid;')
    expect(statements.join('\n')).not.toContain('NOT NULL;')
  })

  it('makes the unit-test fixture follow the migration, so either unit fix passes', () => {
    const { code } = analyzePreset('schema').tests.vitest
    expect(code).toContain("new URL('../../../prisma/migrations/20261218093000_tenant_orders/migration.sql', import.meta.url)")
    expect(code).toContain('total: rescaled ? 4200n : 42')
  })
})

describe.each(PRESETS.map((p) => p.id))('%s: impact graph', (id) => {
  const { graph } = analyzePreset(id)

  it('connects only nodes that exist', () => {
    const ids = new Set(graph.nodes.map((n) => n.id))
    expect(ids.size).toBe(graph.nodes.length)
    expect(graph.edges.filter((e) => !ids.has(e.from) || !ids.has(e.to))).toEqual([])
    expect(ids.has(graph.primary)).toBe(true)
  })

  it.each([0.75, 1.6, 2.4])('lays out without overlapping boxes at aspect %s', (aspect) => {
    const { nodes } = layoutGraph(graph, aspect)
    const overlapping = nodes.flatMap((a, i) => nodes.slice(i + 1).filter((b) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2).map((b) => `${a.id} × ${b.id}`))
    expect(overlapping).toEqual([])
  })
})
