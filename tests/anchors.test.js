// Inline annotations depend on every finding pointing at a real row, on the right side of the diff.
import { describe, expect, it } from 'vitest'
import { analyze } from '../src/engine/analyze.js'
import { parseDiff } from '../src/engine/diff.js'
import { PRESETS } from '../src/lib/presets.js'

const diffOf = (path, ...hunk) => [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, ...hunk, ''].join('\n')

function rowOf(files, finding) {
  const file = files.find((f) => f.path === finding.file)
  const key = finding.side === 'old' ? 'oldNo' : 'newNo'
  const skip = finding.side === 'old' ? '+' : '-'
  return file?.hunks.flatMap((h) => h.lines).find((l) => l.type !== skip && l[key] === finding.line)
}

describe('finding anchors', () => {
  it.each(PRESETS)('every finding of the $id sample lands on a row of the diff', ({ diff, context }) => {
    const { files } = parseDiff(diff)
    const anchored = analyze(diff, context).findings.filter((f) => f.side !== 'context' && f.category !== 'hygiene')
    expect(anchored.length).toBeGreaterThan(5)
    for (const finding of anchored) expect(rowOf(files, finding), `${finding.rule} ${finding.file}:${finding.line}`).toBeDefined()
  })

  it('anchors removals on the old side, where the removed text is', () => {
    // Removed lines are numbered from 40 in the old file and nowhere near that in the new one.
    const diff = [
      diffOf('src/api.js', '@@ -40,4 +12,1 @@', " const x = 1", "-export function legacyTotal(a) { return a }", "-router.get('/api/legacy', (req, res) => res.json({ ok: true }))", '-const flag = process.env.LEGACY_FLAG'),
      diffOf('package.json', '@@ -5,4 +5,3 @@', ' "dependencies": {', '-    "left-pad": "^1.3.0",', '     "react": "^19.0.0"', ' }'),
    ].join('')
    const { files } = parseDiff(diff)
    const { findings } = analyze(diff)
    for (const rule of ['export-removed', 'route-removed', 'env-removed', 'dependency-removed']) {
      const finding = findings.find((f) => f.rule === rule)
      expect(finding?.side, rule).toBe('old')
      expect(rowOf(files, finding)?.type, rule).toBe('-')
    }
  })

  it('anchors a dropped Prisma field on the line that declared it', () => {
    const diff = diffOf('prisma/schema.prisma', '@@ -10,4 +10,3 @@', ' model User {', '   id    Int    @id', '-  nick  String', ' }')
    const finding = analyze(diff).findings.find((f) => f.rule === 'schema-drop-column')
    expect(finding.side).toBe('old')
    expect(rowOf(parseDiff(diff).files, finding).text).toContain('nick')
  })
})

describe('manifest sections', () => {
  it('does not report override pins as dependencies after a nested object closes', () => {
    const diff = diffOf(
      'package.json',
      '@@ -1,6 +1,9 @@',
      '-  "allowScripts": {',
      '-    "esbuild": true',
      '-  },',
      '   "overrides": {',
      '+    "eslint-plugin-react": {',
      '+      "eslint": "$eslint"',
      '+    },',
      '     "effect": "4.0.5",',
      '     "@effect/vitest": "4.0.5"',
      '   },',
    )
    expect(analyze(diff).findings.filter((f) => f.category === 'dependency')).toEqual([])
  })
})

describe('files that cannot be read', () => {
  it('lists binary and mode-only changes instead of dropping them', () => {
    const diff = [
      'diff --git a/logo.png b/logo.png', 'index 1..2 100644', 'Binary files a/logo.png and b/logo.png differ',
      'diff --git a/run.sh b/run.sh', 'old mode 100644', 'new mode 100755',
      diffOf('src/a.js', '@@ -1 +1 @@', '-const a = 1', '+const a = 2'),
    ].join('\n')
    const { files, skipped } = parseDiff(diff)
    expect(files.map((f) => f.path)).toEqual(['src/a.js'])
    expect(skipped).toEqual([{ path: 'logo.png', reason: 'binary' }, { path: 'run.sh', reason: 'no content change' }])
    expect(analyze(diff).skipped).toEqual(skipped)
  })
})
