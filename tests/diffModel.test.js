import { describe, expect, it } from 'vitest'
import { parseDiff } from '../src/engine/diff.js'
import { anchorKey, contextFile, diffRows, groupFiles, intraline, placeAnnotations, rowAnchors } from '../src/lib/diffModel.js'
import { buildTree, flattenTree } from '../src/lib/fileTree.js'

const section = (path, ...hunk) => [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, ...hunk].join('\n')
const [file] = parseDiff(`${section('a.js', '@@ -10,4 +10,3 @@', ' const keep = 1', '-const total = price * 1', '-drop()', '+const total = price * quantity', ' done()')}\n`).files

describe('diffRows', () => {
  it('pairs old and new lines side by side', () => {
    const rows = diffRows(file, 'split')
    expect(rows.map((r) => r.kind)).toEqual(['hunk', 'pair', 'pair', 'pair', 'pair'])
    expect([rows[2].left.text, rows[2].right.text]).toEqual(['const total = price * 1', 'const total = price * quantity'])
    expect(rows[3].right).toBeNull()
  })

  it('lists removals before additions when unified', () => {
    expect(diffRows(file, 'unified').slice(1).map((r) => r.line.type)).toEqual([' ', '-', '-', '+', ' '])
  })

  it('gives every row a unique key', () => {
    const keys = diffRows(file, 'unified').map((r) => r.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('shows a context file without hunk headers', () => {
    const rows = diffRows(contextFile({ path: 'b.js', content: 'one\ntwo' }), 'unified')
    expect(rows.map((r) => r.kind)).toEqual(['line', 'line'])
    expect(rowAnchors(rows[1])).toEqual(['old:2', 'new:2'])
  })
})

describe('intraline', () => {
  it('marks only what changed', () => {
    const before = 'const total = price * 1'
    const after = 'const total = price * quantity'
    const change = intraline(before, after)
    expect(before.slice(...change.before)).toBe('1')
    expect(after.slice(...change.after)).toBe('quantity')
  })

  it('stays quiet when lines are unrelated or identical', () => {
    expect(intraline('drop()', 'const x = await load(id)')).toBeNull()
    expect(intraline('same', 'same')).toBeNull()
  })
})

describe('annotations', () => {
  const rows = diffRows(file, 'split')

  it('attach to the side they were raised on', () => {
    const { byAnchor, notes } = placeAnnotations(rows, [
      { id: 'removed', side: 'old', line: 12 },
      { id: 'added', side: 'new', line: 11 },
      { id: 'elsewhere', side: 'new', line: 400 },
    ])
    expect(byAnchor.get(anchorKey('old', 12)).map((a) => a.id)).toEqual(['removed'])
    expect(byAnchor.get(anchorKey('new', 11)).map((a) => a.id)).toEqual(['added'])
    expect(notes.map((a) => a.id)).toEqual(['elsewhere'])
  })
})

describe('groupFiles', () => {
  it('shows a file changed by several commits once', () => {
    const commit = (line) => section('a.js', `@@ -${line} +${line} @@`, '-x', '+y')
    const [grouped, ...rest] = groupFiles(parseDiff(`${commit(1)}\n${commit(9)}\n`).files)
    expect(rest).toEqual([])
    expect(grouped).toMatchObject({ additions: 2, deletions: 2, parts: 2 })
    expect(grouped.hunks).toHaveLength(2)
  })
})

describe('file tree', () => {
  const tree = buildTree(['z.js', 'apps/web/src/b.ts', 'apps/web/src/a.ts', 'docs/readme.md'].map((path) => ({ path })))

  it('joins single-child folders and puts folders first', () => {
    expect(tree.map((n) => [n.type, n.name])).toEqual([
      ['dir', 'apps/web/src'],
      ['dir', 'docs'],
      ['file', 'z.js'],
    ])
  })

  it('flattens in display order', () => {
    expect(flattenTree(tree).map((f) => f.path)).toEqual(['apps/web/src/a.ts', 'apps/web/src/b.ts', 'docs/readme.md', 'z.js'])
  })
})
