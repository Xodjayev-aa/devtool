import { describe, expect, it } from 'vitest'
import { PRESETS } from '../src/lib/presets.js'
import { analyzePreset, brokenConsumers, rules } from './helpers.js'

describe('Preset 1: breaking auth change', () => {
  const result = analyzePreset('auth')

  it('rates the change critical', () => {
    expect(result.score).toMatchObject({ value: 94, level: 'critical' })
  })

  it('finds the security regressions', () => {
    expect(rules(result, 'critical').sort()).toEqual(['auth-removed', 'cookie-parser-missing', 'ownership-scope-removed', 'route-removed'])
  })

  it('finds the contract changes', () => {
    expect(rules(result)).toEqual(expect.arrayContaining(['export-renamed', 'signature-required-param', 'auth-transport-changed', 'request-field-renamed', 'request-field-required', 'response-field-removed', 'env-renamed', 'dependency-major', 'token-ttl-changed', 'table-without-migration']))
  })

  it('traces every broken consumer, and only flags the unaffected one for review', () => {
    expect(brokenConsumers(result)).toEqual([
      '.env.example',
      'apps/mobile/src/screens/signIn.ts',
      'apps/web/src/features/auth/LoginForm.tsx',
      'apps/web/src/features/checkout/CheckoutButton.tsx',
      'apps/web/src/lib/apiClient.ts',
      'services/api/src/app.ts',
      'services/billing/src/jobs/reconcile.ts',
      'services/notifications/src/consumers/receipts.ts',
    ])
    expect(result.consumers.filter((c) => !c.broken).map((c) => c.path)).toEqual(['apps/web/src/features/orders/OrderStatus.tsx'])
  })
})

describe('Preset 2: database schema migration', () => {
  const result = analyzePreset('schema')

  it('rates the change critical', () => {
    expect(result.score).toMatchObject({ value: 82, level: 'critical' })
  })

  it('finds the destructive and unit-changing operations', () => {
    expect(rules(result, 'critical').sort()).toEqual(['route-removed', 'schema-add-required', 'schema-drop-column', 'schema-drop-table', 'schema-rename-column'])
    expect(rules(result, 'high').sort()).toEqual(['export-renamed', 'response-units-changed', 'schema-type-change'])
  })

  it('traces consumers across TypeScript, Python and React', () => {
    expect(brokenConsumers(result)).toEqual([
      'apps/web/src/features/checkout/CouponInput.tsx',
      'apps/web/src/features/orders/OrderTable.tsx',
      'services/auth/src/lookupUser.ts',
      'services/billing/src/jobs/replacementOrder.ts',
      'services/marketing/export_contacts.py',
      'services/notifications/src/jobs/weeklyDigest.ts',
      'services/reports/src/revenue.ts',
    ])
  })
})

describe.each(PRESETS.map((p) => p.id))('%s: report consistency', (id) => {
  const result = analyzePreset(id)

  it('is deterministic', () => {
    const { durationMs: _a, ...first } = result
    const { durationMs: _b, ...second } = analyzePreset(id)
    expect(second).toEqual(first)
  })

  it('explains every point of the score', () => {
    const total = result.score.factors.reduce((sum, f) => sum + f.points, 0)
    expect(Math.min(100, total)).toBe(result.score.value)
    expect(result.score.factors.every((f) => f.points !== 0)).toBe(true)
  })

  it('offers a fix for every risk', () => {
    const fixed = new Set(result.fixes.map((f) => f.findingId))
    expect(result.findings.filter((f) => f.severity !== 'info' && !fixed.has(f.id)).map((f) => f.rule)).toEqual([])
  })

  it('writes a PR comment that names every broken consumer', () => {
    expect(result.comment).toMatch(/^## .*BlastRadius: Critical risk/)
    for (const path of brokenConsumers(result)) expect(result.comment).toContain(path)
  })
})
