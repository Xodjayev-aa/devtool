import { describe, expect, it } from 'vitest'
import { analyze } from '../src/engine/analyze.js'
import { addLines, preset, rules } from './helpers.js'

describe('input handling', () => {
  it.each([
    ['nothing', ''],
    ['whitespace', '  \n\n '],
    ['prose', 'please review my pull request, thanks'],
    ['binary noise', '\u0000\u0001\uFFFDPNG\r\n\u001a\n'],
    ['a comment-only change', addLines('src/a.ts', '// explain x')],
  ])('scores %s as no risk', (_, input) => {
    const result = analyze(input)
    expect(result.score).toMatchObject({ value: 0, factors: [] })
    expect(result.fixes).toEqual([])
  })

  it('analyzes a bare SQL snippet that is not a diff', () => {
    const result = analyze('DROP TABLE invoices;')
    expect(result.isDiff).toBe(false)
    expect(rules(result, 'critical')).toContain('schema-drop-table')
    expect(result.score.value).toBeGreaterThanOrEqual(50)
  })

  it('treats a diff pasted with Windows line endings the same', () => {
    const { diff, context } = preset('auth')
    const crlf = analyze(diff.replace(/\n/g, '\r\n'), context.replace(/\n/g, '\r\n'))
    expect(crlf.score.value).toBe(analyze(diff, context).score.value)
    expect(crlf.findings.map((f) => f.title)).toEqual(analyze(diff, context).findings.map((f) => f.title))
  })

  it('works without any repo context', () => {
    const result = analyze(preset('auth').diff)
    expect(result.consumers).toEqual([])
    expect(result.score.level).toBe('critical')
  })
})

describe('SQL injection', () => {
  const found = (line) => analyze(addLines('src/db.ts', line)).findings.filter((f) => f.rule === 'sql-injection').map((f) => f.severity)

  it('is critical when request input is interpolated into the query', () => {
    expect(found('await db.query(`SELECT * FROM t WHERE id = ${req.params.id}`)')).toEqual(['critical'])
  })

  it('is high for raw unsafe queries', () => {
    expect(found('await prisma.$queryRawUnsafe(statement)')).toEqual(['high'])
  })

  it.each([
    'await db.query("SELECT * FROM t WHERE id = $1", [req.params.id])',
    'await prisma.$queryRaw`SELECT * FROM t WHERE id = ${req.params.id}`',
    'await prisma.$queryRaw<Row[]>`SELECT * FROM t WHERE id = ${params.id}`',
    'await sql`SELECT * FROM t WHERE id = ${body.id}`',
  ])('accepts bound parameters: %s', (line) => {
    expect(found(line)).toEqual([])
  })
})

describe('pasted input cannot break the report', () => {
  it('escapes table pipes in the PR comment', () => {
    // Assembled at run time so secret scanners do not flag this fake key in the repository.
    const fakeKey = ['sk', 'live', 'abcdefgh12345678'].join('_')
    const result = analyze(addLines('src/a|b.ts', `const key = "${fakeKey}"`))
    expect(rules(result)).toContain('secret-committed')
    expect(result.comment).toContain('src/a\\|b.ts')
  })
})

describe('noise that real pull requests contain', () => {
  const deleted = (path, ...lines) => [`diff --git a/${path} b/${path}`, 'deleted file mode 100644', `--- a/${path}`, '+++ /dev/null', `@@ -1,${lines.length} +0,0 @@`, ...lines.map((l) => `-${l}`), ''].join('\n')

  it.each([
    ['a codegen header', deleted('src/contract.d.ts', '// GENERATED FILE - DO NOT EDIT', 'export type Contract = string')],
    ['a generated folder', deleted('src/generated/client.ts', 'export const client = 1')],
    ['a lockfile', addLines('package-lock.json', '"lodash": { "version": "5.0.0" }')],
  ])('skips %s and says so', (_, diff) => {
    const result = analyze(diff)
    expect(result.findings).toEqual([])
    expect(result.stats.generated).toBe(1)
  })

  it('never skips a migration, whatever its header says', () => {
    expect(rules(analyze(addLines('db/migrations/001.sql', '-- auto-generated', 'DROP TABLE users;')))).toContain('schema-drop-table')
  })

  it('reads Prisma types that take arguments as fields, not as dropped columns', () => {
    const diff = [
      'diff --git a/prisma/schema.prisma b/prisma/schema.prisma',
      '--- a/prisma/schema.prisma',
      '+++ b/prisma/schema.prisma',
      '@@ -1,4 +1,4 @@',
      ' model User {',
      '   id        Int      @id',
      '-  createdAt DateTime @default(now())',
      '+  createdAt DateTime(as: temporal) @default(now())',
      ' }',
      '',
    ].join('\n')
    expect(rules(analyze(diff))).not.toContain('schema-drop-column')
  })

  it('does not ask for re-exports when a migration is renamed', () => {
    const diff = 'diff --git a/db/migrations/1_a.ts b/db/migrations/2_a.ts\nsimilarity index 100%\nrename from db/migrations/1_a.ts\nrename to db/migrations/2_a.ts\n'
    expect(rules(analyze(diff))).toEqual([])
  })
})

describe('route detection across frameworks', () => {
  const change = (path, before, after) => [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, `@@ -1,${before.length} +1,${after.length} @@`, ...before.map((l) => `-${l}`), ...after.map((l) => `+${l}`), ''].join('\n')

  it.each([
    ['Express', 'api/users.js', "router.get('/api/users', list)", "router.get('/api/people', list)"],
    ['Hono', 'api/app.ts', "app.get('/api/users', (c) => c.json([]))", "app.get('/api/people', (c) => c.json([]))"],
    ['Fastify', 'api/server.ts', "fastify.get('/api/users', async () => [])", "fastify.get('/api/people', async () => [])"],
    ['Flask', 'svc/app.py', "@app.route('/api/users', methods=['GET'])\ndef users():", "@app.route('/api/people', methods=['GET'])\ndef users():"],
    ['FastAPI', 'svc/main.py', "@router.get('/api/users')\ndef users():", "@router.get('/api/people')\ndef users():"],
  ])('reports a removed %s route', (_, path, before, after) => {
    expect(rules(analyze(change(path, before.split('\n'), after.split('\n'))), 'critical')).toEqual(['route-removed'])
  })

  it('reports a removed Next.js handler once', () => {
    const handler = (method) => [`export async function ${method}() {`, '  return Response.json({})', '}']
    const result = analyze(change('app/api/posts/route.ts', [...handler('GET'), ...handler('DELETE')], handler('GET')))
    expect(result.findings.filter((f) => f.severity !== 'info').map((f) => f.rule)).toEqual(['route-removed'])
  })
})
