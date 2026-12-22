import { AUTH_MIDDLEWARE } from './detect.js'
import { basename, dirname, joinPath, relativePath, singular, stripExt, tableKey, words } from './lex.js'
import { isGuarded, matchRoute } from './impact.js'

const q = (value) => `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
const unique = (values) => [...new Set(values)]
const isJs = (a) => a.file.language === 'js' && !a.isTest && !a.isGenerated
const byKey = (list, key) => list.reduce((map, item) => map.set(key(item), [...(map.get(key(item)) ?? []), item]), new Map())

function sample(name) {
  const n = String(name).toLowerCase().replace(/_/g, '')
  if (/email/.test(n)) return "'ada@example.com'"
  if (/passwordhash/.test(n)) return "'$2b$12$blastradiusfixturehash'"
  if (/password/.test(n)) return "'correct-horse-battery'"
  if (/refreshtoken/.test(n)) return "'refresh_123'"
  if (/idempotency/.test(n)) return "'idem_123'"
  if (/currency/.test(n)) return "'usd'"
  if (/(amount|total|price|cents)/.test(n)) return '4200'
  if (/percent/.test(n)) return '10'
  if (/(count|qty|quantity|limit)$/.test(n)) return '1'
  if (/(userid|ownerid|^sub)$/.test(n)) return "'user_1'"
  if (/(tenantid|orgid)$/.test(n)) return "'tenant_1'"
  if (/(sessionid|^sid)$/.test(n)) return "'session_1'"
  if (n === 'role') return "'customer'"
  if (n === 'status') return "'open'"
  if (/code$/.test(n)) return "'WELCOME10'"
  if (/(createdat|updatedat|date)$/.test(n)) return "new Date('2026-01-01T00:00:00Z')"
  if (/.id$/.test(n)) return `'${n.slice(0, -2)}_1'`
  if (n === 'id') return "'record_1'"
  return "'example'"
}

const concretePath = (path) =>
  path.replace(/\/([^/]+)\/:(\w+)/g, (_, segment, param) => `/${segment}/${param.toLowerCase() === 'id' ? `${singular(segment)}_1` : sample(param).replace(/'/g, '')}`)

const objectLiteral = (entries) => (entries.length ? `{ ${entries.join(', ')} }` : '{}')
const body = (fields) => objectLiteral(fields.map((f) => `${f}: ${sample(f)}`))

/** `services/api/src/x.ts` → `services/api`; used to place the test file. */
function packageRoot(paths) {
  const roots = paths.map((p) => p.match(/^((?:apps|services|packages)\/[^/]+|.*?)(?=\/?(?:src\/|$))/)?.[1] ?? '')
  const counts = byKey(roots.filter(Boolean), (r) => r)
  return [...counts.entries()].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? ''
}

// ---------------------------------------------------------------------------
// Vitest
// ---------------------------------------------------------------------------

function findApp(context, analyses) {
  for (const file of context) {
    if (file.language !== 'js' || !/express\s*\(\s*\)|new\s+Hono|fastify\s*\(/.test(file.content)) continue
    const named = file.content.match(/export\s+const\s+(\w+)\s*=\s*(?:express|new\s+Hono|fastify)\b/)?.[1]
    if (named) return { path: file.path, named }
    if (/export\s+default\s+app\b/.test(file.content)) return { path: file.path, named: null }
  }
  const routers = analyses.filter(isJs).flatMap((a) =>
    a.next.exports.filter((e) => /router|routes/i.test(e.name) && a.next.routes.some((r) => r.receiver === e.name)).map((e) => ({ path: a.file.path, name: e.name })),
  )
  return routers.length ? { routers } : null
}

/** A guard imported above the diff hunks: assume `<src>/middleware/<name>`. */
function conventionalGuard(sources) {
  for (const analysis of sources) {
    const name = analysis.next.routes.flatMap((r) => r.middleware).find((m) => AUTH_MIDDLEWARE.test(m))
    const src = analysis.file.path.match(/^(.*?src)\//)?.[1]
    if (name && src) return { names: [{ name }], resolved: `${src}/middleware/${name}`, assumed: true }
  }
  return null
}

/** Modules imported by the changed files, resolved to repo paths. */
function localImports(analyses) {
  return analyses.filter(isJs).flatMap((a) =>
    [...a.old.imports, ...a.next.imports]
      .filter((i) => i.source.startsWith('.'))
      .map((i) => ({ ...i, resolved: joinPath(dirname(a.file.path), i.source), from: a.file.path })),
  )
}

const PRISMA_WRITES = /^(create|update|upsert)$/

function prismaModelsUsed(analyses, findings) {
  const models = new Map()
  for (const analysis of analyses.filter(isJs)) {
    for (const side of [analysis.old, analysis.next]) {
      for (const access of side.db) {
        if (access.via !== 'prisma') continue
        const model = models.get(access.table) ?? { ops: new Set(), fields: new Set(['id']) }
        models.set(access.table, model)
        model.ops.add(access.op)
        for (const field of [...access.fields, ...access.dataKeys, ...access.whereKeys]) model.fields.add(field)
        for (const response of side.responses.filter((r) => r.route && r.route === access.route && r.success)) {
          for (const field of response.nested) if (field !== 'error') model.fields.add(field)
        }
      }
    }
  }
  for (const f of findings.filter((x) => x.rule === 'ownership-scope-removed')) {
    models.get(f.meta.table)?.ops.add('findFirst').add('findUnique')
  }
  // Login handlers look the user up above the hunk, so the diff never shows that query.
  const checksPasswords = analyses.filter(isJs).some((a) => [...a.old.imports, ...a.next.imports].some((i) => /bcrypt|argon|password/i.test(i.source)))
  if (checksPasswords && !models.has('user')) models.set('user', { ops: new Set(['findUnique', 'findFirst']), fields: new Set(['id']) })
  for (const [name, model] of models) {
    if (name === 'user') model.fields.add('email').add('role').add('passwordHash')
    model.fields.delete('orders')
  }
  return models
}

function fixtureLiteral(name, model, models) {
  const entries = [...model.fields].flatMap((field) => {
    if (field === 'id') return [`id: '${name}_1'`]
    if (field === 'status' && name === 'payment') return ["status: 'succeeded'"]
    if (models.has(field) && field !== name) return [`${field}: { id: '${field}_1', role: 'customer', email: 'ada@example.com' }`]
    return /^(user|session|order|payment)$/.test(field) ? [`${field}: { id: '${field}_1', role: 'customer' }`] : [`${field}: ${sample(field)}`]
  })
  return `{ ${entries.join(', ')} }`
}

function sdkMocks(analyses) {
  const mocks = []
  const added = analyses.filter(isJs).flatMap((a) => a.added.map((l) => l.text)).join('\n')
  const usesStripe = analyses.some((a) => [...a.old.imports, ...a.next.imports].some((i) => i.source === 'stripe')) || /\bstripe\s*\.\s*paymentIntents/.test(added)
  if (usesStripe) {
    mocks.push(
      "vi.mock('stripe', () => ({",
      '  default: class {',
      "    paymentIntents = { create: vi.fn(async () => ({ id: 'pi_123', status: 'requires_confirmation', client_secret: 'pi_123_secret' })) }",
      '  },',
      '}))',
    )
  }
  return mocks
}

function vitestSuite({ analyses, findings, consumers, context, routes }) {
  const sources = analyses.filter(isJs)
  const root = packageRoot(sources.map((a) => a.file.path))
  const path = `${root ? `${root}/` : ''}tests/blast-radius.regression.test.ts`
  const rel = (target) => relativePath(dirname(path), stripExt(target))
  const testDir = dirname(path)

  const http = []
  const modules = []
  const config = []
  const database = []
  const cases = []
  const addCase = (bucket, name, lines) => {
    cases.push(name)
    bucket.push('', `it(${q(name)}, ${lines.some((l) => l.includes('await ')) ? 'async ' : ''}() => {`, ...lines.map((l) => `  ${l}`), '})')
  }

  const app = findApp(context, analyses)
  const imports = localImports(analyses)
  const dbImport = imports.find((i) => i.names.some((n) => n.name === 'prisma'))
  const models = dbImport ? prismaModelsUsed(analyses, findings) : new Map()

  // Is authentication itself changing? If so use real tokens, otherwise stub the guard.
  const authChanged = findings.some((f) => ['auth-transport-changed', 'jwt-verification-removed'].includes(f.rule))
  const guardImport = imports.find((i) => i.names.some((n) => AUTH_MIDDLEWARE.test(n.name))) ?? conventionalGuard(sources)
  const oldEnv = sources.flatMap((a) => a.old.env)
  const newEnv = sources.flatMap((a) => a.next.env)
  const envNames = unique([...newEnv, ...oldEnv].map((e) => e.name))
  const jwtSecret = envNames.find((n) => /(JWT|AUTH|SESSION|TOKEN)\w*(SECRET|KEY)/.test(n))
  const usesJwt = sources.some((a) => [...a.old.imports, ...a.next.imports].some((i) => i.source === 'jsonwebtoken'))
  const realTokens = authChanged && usesJwt && !!jwtSecret
  const cookie = sources.flatMap((a) => a.next.auth).find((a) => a.transport === 'cookie')?.name
  const claimsType = sources.flatMap((a) => a.next.types).find((t) => /claims|payload|session|jwt/i.test(t.name) && t.fields.has('sub'))
  const claimKeys = unique([
    'sub',
    ...(claimsType ? [...claimsType.fields.keys()] : ['role']),
    ...sources.flatMap((a) => a.added.flatMap((l) => [...l.text.matchAll(/req\.user\.(\w+)/g)].map((m) => m[1]))),
  ])
  const claims = claimKeys.map((k) => (k === 'sub' ? 'sub' : `${k}: ${sample(k)}`)).join(', ')

  let needsRequest = false
  let needsAuth = false
  let needsToken = false
  let needsFs = false
  const auth = (route) => {
    if (!route || !isGuarded(route)) return ''
    if (!realTokens) return ''
    needsAuth = true
    return '.set(asUser())'
  }

  const routeOf = (key) => routes.get(key)
  const consumerBody = (key) => {
    for (const file of context) {
      for (const call of file.calls) {
        if (call.bodyKeys?.length && matchRoute(call, routes)?.key === key) return call.bodyKeys
      }
    }
    return null
  }
  const legacyFields = (key) => {
    const fromClient = consumerBody(key)
    if (fromClient) return fromClient
    const fromCode = unique(sources.flatMap((a) => a.old.requests.filter((r) => r.route === key && r.source === 'body').map((r) => r.field)))
    if (fromCode.length) return fromCode
    return /log-?in|sign-?in|session/i.test(key) ? ['email', 'password'] : []
  }
  const request = (key, { authenticate = true, fields = null } = {}) => {
    needsRequest = true
    const route = routeOf(key)
    const method = key.slice(0, key.indexOf(' ')).toLowerCase()
    const url = concretePath(route?.path ?? key.slice(key.indexOf(' ') + 1))
    const send = /^(post|put|patch)$/.test(method) ? `.send(${body(fields ?? legacyFields(key))})` : ''
    return `await request(app).${method === 'all' ? 'get' : method}(${q(url)})${authenticate ? auth(route) : ''}${send}`
  }

  const appAvailable = !!app
  const httpFindings = findings.filter((f) => f.subject.type === 'route')
  if (appAvailable) {
    for (const f of httpFindings.filter((x) => x.rule === 'auth-removed')) {
      addCase(http, `${f.subject.key} rejects anonymous requests`, [`const res = ${request(f.subject.key, { authenticate: false })}`, 'expect(res.status).toBe(401)'])
    }
    for (const f of httpFindings.filter((x) => x.rule === 'ownership-scope-removed' && models.has(x.meta.table))) {
      const model = f.meta.table
      const route = routeOf(f.subject.key)
      needsRequest = true
      let header = ''
      if (realTokens) {
        needsAuth = true
        header = ".set(asUser('user_1'))"
      }
      addCase(http, `${f.subject.key} hides records owned by another user`, [
        `const foreign: Record<string, unknown> = { ...fixtures.${model}, id: '${model}_2', ${f.meta.keys.map((k) => `${k}: '${k.replace(/_?id$/i, '')}_2'`).join(', ')} }`,
        'const scoped = async ({ where }: { where: Record<string, unknown> }) =>',
        '  Object.entries(where).every(([key, value]) => foreign[key] === value) ? foreign : null',
        `db.${model}.findFirst.mockImplementation(scoped)`,
        `db.${model}.findUnique.mockImplementation(scoped)`,
        `const res = await request(app).get(${q(concretePath(route?.path ?? '').replace(`${model}_1`, `${model}_2`))})${header}`,
        'expect(res.status).toBe(404)',
      ])
    }
    for (const f of httpFindings.filter((x) => x.rule === 'route-removed')) {
      const route = routeOf(f.subject.key)
      addCase(http, `keeps serving ${f.subject.key} until clients migrate`, [
        `const res = ${request(f.subject.key)}`,
        route && isGuarded(route) && !realTokens ? 'expect(res.status).not.toBe(404)' : `expect([404, 405]).not.toContain(res.status)`,
      ])
    }
    for (const [key, list] of byKey(httpFindings.filter((x) => x.rule === 'request-field-renamed' || x.rule === 'request-field-required'), (f) => f.subject.key)) {
      addCase(http, `${key} still accepts the request body existing clients send`, [
        `// Existing clients do not send ${list.map((f) => f.meta.replacement ?? f.meta.field).join(' or ')}`,
        `const res = ${request(key)}`,
        'expect(res.status).toBeLessThan(400)',
      ])
    }
    for (const [key, list] of byKey(httpFindings.filter((x) => x.rule === 'response-field-removed'), (f) => f.subject.key)) {
      // Send old and new request fields so only the response shape is under test.
      const added = findings.filter((f) => f.subject.key === key && f.rule.startsWith('request-field')).map((f) => f.meta.replacement ?? f.meta.field)
      const fields = added.length ? unique([...legacyFields(key), ...added]) : null
      addCase(http, `${key} still returns ${list.map((f) => `\`${f.meta.field}\``).join(', ')}`, [
        `const res = ${request(key, { fields })}`,
        'expect(res.status).toBe(200)',
        ...list.map((f) => `expect(res.body).toHaveProperty(${q(f.meta.field)})`),
      ])
    }
    for (const f of httpFindings.filter((x) => x.rule === 'response-units-changed')) {
      const { column, table, rescale } = f.meta
      const model = [...models.keys()].find((m) => tableKey(m) === tableKey(table))
      const response = sources.flatMap((a) => a.next.responses).find((r) => r.route === f.subject.key && r.success)
      if (!model || !response) continue
      const isList = !response.keys.includes(column)
      const stored = rescale.operator === '×' ? 42 * rescale.factor : 42
      const literal = /bigint/i.test(f.before ?? '') ? `${stored}n` : `${stored}`
      const access = isList ? `res.body.${response.keys[0]}[0].${column}` : `res.body.${column}`
      // The stored value depends on the migration, so read it: the test then holds whether the
      // team converts at the API boundary or stops rescaling the column.
      const migration = findings.find((x) => x.meta.op?.rescale === rescale)?.file
      const setup = []
      let value = literal
      if (/\.sql$/i.test(migration ?? '')) {
        needsFs = true
        const operator = rescale.operator === '×' ? '\\*' : '\\/'
        setup.push(
          '// Store the row the way the migration leaves it: still rescaled, or untouched',
          `const migration = readFileSync(new URL(${q(relativePath(testDir, migration))}, import.meta.url), 'utf8')`,
          `const rescaled = /^(?!\\s*--).*\\bUSING\\b[^;]*\\b${column}"?\\s*${operator}\\s*${rescale.factor}\\b/im.test(migration)`,
        )
        value = `rescaled ? ${literal} : 42`
      } else setup.push(`// ${stored} is how the migrated row stores 42`)
      addCase(http, `${f.subject.key} returns \`${column}\` in the original unit`, [
        ...setup,
        `db.${model}.findMany.mockResolvedValue([{ ...fixtures.${model}, ${column}: ${value} }])`,
        `const res = ${request(f.subject.key)}`,
        `expect(${access}).toBe(42)`,
      ])
    }
    const transport = findings.find((f) => f.rule === 'auth-transport-changed')
    if (transport && realTokens) {
      const guarded = [...routes.values()].find((r) => !r.removed && isGuarded(r))
      if (guarded) {
        needsAuth = true
        needsRequest = true
        const method = guarded.method.toLowerCase()
        const send = /^(post|put|patch)$/.test(method) ? `.send(${body(sources.flatMap((a) => a.next.requests.filter((r) => r.route === guarded.key).map((r) => r.field)))})` : ''
        addCase(http, 'accepts Bearer tokens from existing mobile and server clients', [
          `const res = await request(app).${method}(${q(concretePath(guarded.path))}).set({ Authorization: asUser().Authorization })${send}`,
          'expect(res.status).not.toBe(401)',
        ])
        if (cookie) {
          addCase(http, `accepts the \`${cookie}\` cookie from browsers`, [
            `const res = await request(app).${method}(${q(concretePath(guarded.path))}).set({ Cookie: asUser().Cookie })${send}`,
            'expect(res.status).not.toBe(401)',
          ])
        }
      }
    }
  }

  // Module-level contracts.
  const moduleAlias = (file) => `${words(basename(stripExt(file))).map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join('')}Module`
  const usedModules = new Map()
  const load = (file) => {
    usedModules.set(file, moduleAlias(file))
    return usedModules.get(file)
  }
  const argument = (param) => {
    if (/token/i.test(param.name) && !/refresh/i.test(param.name) && realTokens) {
      needsToken = true
      return 'token()'
    }
    return sample(param.name)
  }
  for (const f of findings.filter((x) => x.subject.type === 'symbol' && sources.some((a) => a.file.path === x.subject.file))) {
    const { name, oldParams, member, owner, namedOwner } = f.meta
    if (member) {
      // Methods are reached through the class, so only a named class export can be checked.
      const source = sources.find((a) => a.file.path === f.subject.file)
      const isClass = namedOwner !== false && source.next.exports.concat(source.old.exports).some((e) => e.name === owner && e.kind === 'class')
      if (!isClass) continue
      if (f.rule === 'method-removed') {
        const alias = load(f.subject.file)
        addCase(modules, `still has \`${owner}.${name}\` for existing callers`, [`expect(${alias}.${owner}.prototype).toHaveProperty(${q(name)})`])
      } else if (f.rule === 'signature-required-param' && oldParams) {
        const alias = load(f.subject.file)
        const args = oldParams.filter((p) => !p.optional && !p.hasDefault).map(argument).join(', ')
        addCase(modules, `\`${owner}.${name}\` still accepts its previous arguments`, [
          '// Type-level guard: fails under `tsc --noEmit` or `vitest --typecheck`',
          `expectTypeOf(${alias}.${owner}.prototype.${name}).toBeCallableWith(${args})`,
        ])
      }
    } else if (f.rule === 'export-renamed' || f.rule === 'export-removed') {
      const alias = load(f.subject.file)
      addCase(modules, `still exports \`${name}\` for existing importers`, [`expect((${alias} as Record<string, unknown>).${name}).toBeTypeOf('function')`])
    } else if (f.rule === 'signature-required-param' && oldParams) {
      const alias = load(f.subject.file)
      const args = oldParams.filter((p) => !p.optional && !p.hasDefault).map(argument).join(', ')
      addCase(modules, `\`${name}\` still accepts its previous arguments`, [
        '// Type-level guard: fails under `tsc --noEmit` or `vitest --typecheck`',
        `expectTypeOf(${alias}.${name}).toBeCallableWith(${args})`,
        `expect(() => ${alias}.${name}(${args})).not.toThrow()`,
      ])
    } else if (f.rule === 'sync-to-async' && oldParams) {
      const alias = load(f.subject.file)
      addCase(modules, `\`${name}\` stays synchronous for existing callers`, [`expect(${alias}.${name}(${oldParams.map(argument).join(', ')})).not.toBeInstanceOf(Promise)`])
    }
  }

  let needsJwtImport = false
  const ttl = findings.find((f) => f.rule === 'token-ttl-changed')
  if (ttl && usesJwt) {
    const analysis = sources.find((a) => a.file.path === ttl.file)
    const signer = analysis?.next.functions.find((fn) => fn.exported && /^(sign|issue|create)/i.test(fn.name))
    const seconds = String(ttl.meta.after).match(/^(\d+)\s*([smhd])?$/)
    if (signer && seconds) {
      const alias = load(ttl.file)
      needsJwtImport = true
      const expected = Number(seconds[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[seconds[2] ?? 's']
      addCase(modules, `\`${signer.name}\` issues tokens that live for ${ttl.meta.after}`, [
        `const decoded = jwt.decode(${alias}.${signer.name}(${signer.params.map((p) => sample(p.name)).join(', ')})) as jwt.JwtPayload`,
        `expect(decoded.exp! - decoded.iat!).toBe(${expected})`,
      ])
    }
  }

  const exampleFile = context.find((c) => /(^|\/)\.env(\.[\w.]+)?$|\.env\.example$/.test(c.path))
  for (const f of findings.filter((x) => (x.rule === 'env-renamed' || x.rule === 'env-added') && x.meta.required)) {
    if (!exampleFile) continue
    needsFs = true
    addCase(config, `documents ${f.meta.name} in ${exampleFile.path}`, [
      `const example = readFileSync(new URL(${q(relativePath(testDir, exampleFile.path))}, import.meta.url), 'utf8')`,
      `expect(example).toMatch(/^${f.meta.name}=/m)`,
    ])
  }

  // Schema contracts run against a real, migrated Postgres.
  const ops = findings.filter((f) => f.meta.op).map((f) => f.meta.op)
  for (const op of ops) {
    const column = `await column(${q(op.table)}, ${q(op.column ?? '')})`
    if (op.kind === 'rename-column' && !op.codeOnly) {
      addCase(database, `${op.table}.${op.column} stays readable during the rollout`, [`expect(${column}).toBeDefined()`])
    } else if (op.kind === 'drop-column') {
      addCase(database, `${op.table}.${op.column} is not dropped while code still reads it`, [`expect(${column}).toBeDefined()`])
    } else if (op.kind === 'add-required') {
      addCase(database, `inserts that omit ${op.table}.${op.column} keep working`, [
        `const definition = ${column}`,
        "// No column, a nullable one, or one with a default: old writers are fine in all three",
        "expect(!definition || definition.is_nullable === 'YES' || definition.column_default !== null).toBe(true)",
      ])
    } else if (op.kind === 'type-change' && op.rescale) {
      addCase(database, `${op.table}.${op.column} keeps its original unit`, [
        `// ${op.type} storage means the value was rescaled ${op.rescale.operator}${op.rescale.factor}`,
        `expect((${column}).data_type).not.toBe(${q(op.type.toLowerCase())})`,
      ])
    } else if (op.kind === 'drop-table') {
      addCase(database, `${op.table} still exists for services that query it`, [
        `const { rows } = await sql.query('SELECT to_regclass($1) AS table', [${q(`public.${op.table}`)}])`,
        'expect(rows[0].table).not.toBeNull()',
      ])
    }
  }

  if (!cases.length) {
    for (const analysis of sources) {
      const exported = analysis.next.functions.filter((f) => f.exported)
      if (!exported.length) continue
      const alias = load(analysis.file.path)
      for (const fn of exported.slice(0, 4)) addCase(modules, `exports \`${fn.name}\``, [`expect(${alias}.${fn.name}).toBeTypeOf('function')`])
    }
  }
  if (!cases.length) return { path, language: 'ts', code: '', cases }

  // ---- assemble ----
  const vitestImports = ['describe', 'it', 'expect', 'vi']
  if (modules.some((l) => l.includes('expectTypeOf'))) vitestImports.push('expectTypeOf')
  if (needsRequest && models.size) vitestImports.push('beforeEach')
  if (database.length) vitestImports.push('beforeAll', 'afterAll')

  const out = [
    '// Generated by BlastRadius. Each test guards a contract this diff changes;',
    '// a failure means existing clients, data or deploys break.',
  ]
  if (needsFs) out.push("import { readFileSync } from 'node:fs'")
  out.push(`import { ${vitestImports.join(', ')} } from 'vitest'`)
  if (needsRequest) out.push("import request from 'supertest'")
  if (needsAuth || needsToken || needsJwtImport) out.push("import jwt from 'jsonwebtoken'")
  if (database.length) out.push("import pg from 'pg'")

  if (envNames.length && (needsRequest || usedModules.size)) {
    // A renamed secret gets one value under both names, so tests run against old and new code alike.
    const aliases = new Map(findings.filter((f) => f.rule === 'env-renamed').map((f) => [f.meta.from, f.meta.name]))
    out.push('', ...envNames.map((n) => `process.env.${n} ??= ${q(`test_${(aliases.get(n) ?? n).toLowerCase()}`)}`))
  }

  const stubbed = []
  if (needsRequest && models.size) {
    out.push('', 'const db = vi.hoisted(() => ({')
    for (const [name, model] of models) out.push(`  ${name}: { ${[...model.ops].map((op) => `${op}: vi.fn()`).join(', ')} },`)
    out.push('}))')
    stubbed.push(`vi.mock(${q(rel(dbImport.resolved))}, () => ({ prisma: db }))`)
  }
  if (needsRequest) {
    stubbed.push(...sdkMocks(analyses))
    for (const i of byKey(imports.filter((x) => x.names.some((n) => /^(verify|compare|check)Password$/.test(n.name))), (x) => x.resolved).values()) {
      stubbed.push(`vi.mock(${q(rel(i[0].resolved))}, () => ({ ${i[0].names.map((n) => `${n.name}: vi.fn(async () => true)`).join(', ')} }))`)
    }
    if (!realTokens && guardImport) {
      if (guardImport.assumed) stubbed.push('// The guard is imported outside this diff; adjust the path if it lives elsewhere')
      stubbed.push(
        `vi.mock(${q(rel(guardImport.resolved))}, () => ({`,
        ...guardImport.names.map((n) => `  ${n.name}: (req: any, _res: any, next: () => void) => { req.user = { ${claimKeys.map((k) => `${k}: ${k === 'sub' ? "'user_1'" : sample(k)}`).join(', ')} }; next() },`),
        '}))',
      )
    }
  }
  if (stubbed.length) out.push('', ...stubbed)

  const lazy = []
  if (needsRequest && app) {
    if (app.routers) {
      lazy.push("const { default: express } = await import('express')")
      for (const router of app.routers) lazy.push(`const { ${router.name} } = await import(${q(rel(router.path))})`)
      lazy.push('const app = express()', 'app.use(express.json())', ...app.routers.map((r) => `app.use(${r.name})`))
    } else {
      lazy.push(app.named ? `const { ${app.named}: app } = await import(${q(rel(app.path))})`.replace('{ app: app }', '{ app }') : `const { default: app } = await import(${q(rel(app.path))})`)
    }
  }
  for (const [file, alias] of usedModules) lazy.push(`const ${alias} = await import(${q(rel(file))})`)
  if (lazy.length) out.push('', ...lazy)

  if (needsAuth || needsToken) {
    out.push(
      '',
      `const token = (sub = 'user_1') => jwt.sign({ ${claims} }, process.env.${jwtSecret}!, { expiresIn: '5m' })`,
    )
    if (needsAuth) out.push(`const asUser = (sub = 'user_1') => ({ Authorization: \`Bearer \${token(sub)}\`, Cookie: \`${cookie ?? 'session'}=\${token(sub)}\` })`)
  }

  if (needsRequest && models.size) {
    out.push('', 'const fixtures = {')
    for (const [name, model] of models) out.push(`  ${name}: ${fixtureLiteral(name, model, models)},`)
    out.push('}', '', 'beforeEach(() => {', '  vi.clearAllMocks()')
    for (const [name, model] of models) {
      for (const op of model.ops) {
        if (/^findMany$/.test(op)) out.push(`  db.${name}.${op}.mockResolvedValue([fixtures.${name}])`)
        else if (PRISMA_WRITES.test(op)) out.push(`  db.${name}.${op}.mockImplementation(async ({ data }) => ({ ...fixtures.${name}, ...data }))`)
        else out.push(`  db.${name}.${op}.mockResolvedValue(fixtures.${name})`)
      }
    }
    out.push('})')
  }

  const indent = (lines) => lines.map((l) => (l ? `  ${l}` : ''))
  const suite = (title, lines) => {
    if (lines.length) out.push('', `describe(${q(title)}, () => {`, ...indent(lines.slice(1)), '})')
  }
  suite('HTTP contracts', http)
  suite('Module contracts', modules)
  suite('Deploy configuration', config)
  if (database.length) {
    out.push(
      '',
      "// Needs a migrated database: TEST_DATABASE_URL=postgres://… npx vitest run",
      "describe.skipIf(!process.env.TEST_DATABASE_URL)('migration safety', () => {",
      '  const sql = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL })',
      '  beforeAll(() => sql.connect())',
      '  afterAll(() => sql.end())',
      '',
      '  const column = async (table: string, name: string) =>',
      "    (await sql.query('SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = $1 AND column_name = $2', [table, name])).rows[0]",
      ...indent(database),
      '})',
    )
  }
  return { path, language: 'ts', code: `${out.join('\n')}\n`, cases }
}

// ---------------------------------------------------------------------------
// Playwright
// ---------------------------------------------------------------------------

function pagePath(file) {
  const name = basename(stripExt(file.path))
  const known = name.match(/^(Login|SignIn|SignUp|Register|Checkout|Settings|Dashboard|Profile)/i)?.[1]
  if (known) return `/${known.toLowerCase()}`
  const feature = file.path.match(/(?:features|pages|routes|screens)\/([\w-]+)\//)?.[1]
  return `/${feature ?? words(name.replace(/(Form|Button|Table|Status|Input|Page|View|Panel|Card|List)$/, '')).join('-')}`
}

const attribute = (content, name) => [...content.matchAll(new RegExp(`${name}=["']([^"'{}]+)["']`, 'g'))].map((m) => m[1])
const textOf = (content, tag) => [...content.matchAll(new RegExp(`<${tag}\\b(?:[^>{]|\\{(?:[^{}]|\\{[^{}]*\\})*\\})*>\\s*([^<>{}]+?)\\s*</${tag}>`, 'g'))].map((m) => m[1])

function componentName(file) {
  return file.content.match(/export\s+(?:default\s+)?(?:function|const)\s+([A-Z]\w*)/)?.[1] ?? basename(stripExt(file.path))
}

function playwrightSuite({ analyses, consumers, context, routes, findings }) {
  const sources = analyses.filter(isJs)
  const path = 'e2e/blast-radius.spec.ts'
  const tests = []
  const cases = []
  const loginRoute = [...routes.values()].find((r) => !r.removed && r.method === 'POST' && /log-?in|sign-?in/i.test(r.path))
  let needsSignIn = false
  const addTest = (name, fixtures, lines) => {
    cases.push(name)
    tests.push('', `test(${q(name)}, async ({ ${fixtures} }) => {`, ...lines.map((l) => `  ${l}`), '})')
  }
  const glob = (p) => q(`**${p.replace(/:\w+/g, '*')}`)

  for (const consumer of consumers.filter((c) => c.broken)) {
    const file = context.find((f) => f.path === consumer.path)
    if (!file) continue
    const call = file.calls.find((c) => consumer.reasons.some((r) => r.broken && r.line === c.line)) ?? file.calls[0]
    const route = call ? matchRoute(call, routes) : null
    const name = componentName(file)

    if (/\.(tsx|jsx)$/.test(file.path) && route) {
      const labels = unique([...textOf(file.content, 'label'), ...attribute(file.content, 'aria-label')])
      const buttons = textOf(file.content, 'button')
      const testIds = attribute(file.content, 'data-testid')
      const isLogin = loginRoute && route.key === loginRoute.key
      const lines = []
      if (!isLogin && isGuarded(route) && loginRoute) {
        needsSignIn = true
        lines.push('await signIn(page)')
      }
      const listen = `const response = page.waitForResponse(${glob(call.path.replace(/\$\{[^}]*\}/g, '*'))})`
      if (!buttons.length) lines.push(listen)
      lines.push(`await page.goto(${q(pagePath(file))})`)
      for (const label of labels) {
        const value = /password/i.test(label) ? 'E2E.password' : /mail/i.test(label) ? 'E2E.email' : /code|coupon/i.test(label) ? "'WELCOME10'" : "'blast-radius'"
        lines.push(`await page.getByLabel(${q(label)}).fill(${value})`)
      }
      if (buttons.length) lines.push(listen, `await page.getByRole('button', { name: ${q(buttons[0])} }).click()`)
      lines.push('expect((await response).status()).toBeLessThan(400)')

      const stored = file.content.match(/localStorage\.setItem\(\s*['"]([\w-]+)['"]/)?.[1]
      const redirect = file.content.match(/(?:location\.assign\(|navigate\(|router\.push\()\s*`(\/[\w/-]*)\$\{/)?.[1]
      if (stored) {
        lines.push('// A missing field would be stored as the string "undefined"')
        lines.push(`await expect.poll(() => page.evaluate(() => localStorage.getItem(${q(stored)}))).toMatch(/^[\\w-]+\\.[\\w-]+\\.[\\w-]+$/)`)
      }
      if (redirect) lines.push(`await expect(page).toHaveURL(new RegExp(${q(`${redirect}(?!undefined)[\\w-]+$`)}))`)
      const units = findings.find((f) => f.rule === 'response-units-changed' && f.subject.key === route.key)
      const listKey = sources.flatMap((a) => a.next.responses).find((r) => r.route === route.key && r.success)?.keys[0]
      if (units && listKey) {
        lines.push(`const { ${listKey}: rows } = await (await response).json()`)
        lines.push(`// Seed data keeps order totals under $1,000; cents would read 100× larger`)
        lines.push(`for (const row of rows) expect(row.${units.meta.column}).toBeLessThan(1_000)`)
      }
      for (const id of testIds) {
        lines.push(`await expect(page.getByTestId(${q(id)})).toBeVisible()`)
        lines.push(`await expect(page.getByTestId(${q(id)})).not.toContainText(/undefined|NaN/)`)
      }
      addTest(`${name} still works end to end`, 'page', lines)
    } else if (route && !/\.(tsx|jsx)$/.test(file.path) && file.language === 'js') {
      const reads = [...call.reads].filter((r) => findings.some((f) => f.rule === 'response-field-removed' && f.subject.key === route.key && f.meta.field === r))
      if (!reads.length && !route.removed) continue
      const credential = (field) => (/password/i.test(field) ? 'E2E.password' : /mail/i.test(field) ? 'E2E.email' : sample(field))
      const data = call.bodyKeys?.length ? `, { data: ${objectLiteral(call.bodyKeys.map((field) => `${field}: ${credential(field)}`))} }` : ''
      const url = concretePath(call.path.replace(/\$\{[^}]*\}/g, `${singular(route.path.split('/').filter(Boolean).at(-2) ?? 'record')}_1`))
      const lines = [
        `const res = await request.${call.method === 'ANY' ? 'get' : call.method.toLowerCase()}(${q(url)}${data})`,
        route.removed ? 'expect(res.status()).not.toBe(404)' : 'expect(res.status()).toBeLessThan(400)',
      ]
      for (const field of reads) lines.push(`expect(await res.json()).toHaveProperty(${q(field)})`)
      addTest(`${consumer.service} contract: ${basename(file.path)} can still call ${route.key}`, 'request', lines)
    }
  }

  for (const f of findings.filter((x) => x.rule === 'auth-removed')) {
    const route = routes.get(f.subject.key)
    if (!route) continue
    addTest(`${f.subject.key} is not readable without signing in`, 'playwright', [
      'const anonymous = await playwright.request.newContext({ baseURL: E2E.baseURL })',
      `const res = await anonymous.${route.method.toLowerCase()}(${q(concretePath(route.path))})`,
      'expect(res.status()).toBe(401)',
      'await anonymous.dispose()',
    ])
  }

  if (!tests.length) {
    for (const route of [...routes.values()].filter((r) => !r.removed && r.method === 'GET').slice(0, 3)) {
      addTest(`${route.key} responds`, 'request', [`const res = await request.get(${q(concretePath(route.path))})`, 'expect(res.status()).toBeLessThan(500)'])
    }
  }
  if (!cases.length) return { path, language: 'ts', code: '', cases }

  const out = [
    '// Generated by BlastRadius: user journeys through every consumer this diff breaks.',
    '// Run against a seeded stack: E2E_BASE_URL=http://localhost:5173 npx playwright test',
    `import { expect, test${needsSignIn ? ', type Page' : ''} } from '@playwright/test'`,
    '',
    'const E2E = {',
    "  baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',",
    "  email: process.env.E2E_EMAIL ?? 'ada@example.com',",
    "  password: process.env.E2E_PASSWORD ?? 'correct-horse-battery',",
    '}',
    '',
    'test.use({ baseURL: E2E.baseURL })',
  ]
  if (needsSignIn) {
    const path_ = loginRoute.path
    out.push(
      '',
      'async function signIn(page: Page) {',
      '  // page.request shares cookies with the page; the token covers header-based clients',
      `  const res = await page.request.post(${q(path_)}, { data: { email: E2E.email, password: E2E.password } })`,
      '  const data = await res.json()',
      "  await page.addInitScript((value) => localStorage.setItem('token', value), data.accessToken ?? data.token)",
      '}',
    )
  }
  out.push(...tests)
  return { path, language: 'ts', code: `${out.join('\n')}\n`, cases }
}

export function buildTests(input) {
  return { vitest: vitestSuite(input), playwright: playwrightSuite(input) }
}
