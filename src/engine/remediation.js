import { dirname, findClosing, objectEntries, relativePath, stripExt, tableKey, words } from './lex.js'
import { SEVERITY_RANK } from './severity.js'

const code = (value) => `\`${value}\``
const pascal = (name) => words(tableKey(name)).map((w) => w[0].toUpperCase() + w.slice(1)).join('')

const defaultArgument = (param) => {
  if (/id$|key$/i.test(param.name)) return 'randomUUID()'
  if (/options|opts|config|params/i.test(param.name) || /Options|Config/.test(param.type ?? '')) return '{}'
  return 'undefined'
}

function compatibilityWrapper(name, target, oldParams, newParams) {
  if (!oldParams || !newParams) return { code: `/** @deprecated Use ${target}. */\nexport const ${name} = ${target}`, lang: 'ts' }
  const signature = oldParams.map((p) => `${p.name}${p.optional ? '?' : ''}${p.type ? `: ${p.type}` : ''}`).join(', ')
  const newNames = newParams.map((p) => p.name)
  const args = newParams
    .map((p, i) => {
      if (oldParams.some((q) => q.name === p.name)) return p.name
      // Same position and type under a new name is a rename: forward the old value.
      const previous = oldParams[i]
      if (previous && !newNames.includes(previous.name) && previous.type === p.type) return previous.name
      return p.optional || p.hasDefault ? null : defaultArgument(p)
    })
    .filter((a) => a !== null)
  const needsUuid = args.includes('randomUUID()')
  return {
    code: `${needsUuid ? "import { randomUUID } from 'node:crypto'\n\n" : ''}/** @deprecated Use ${target}. */\nexport function ${name}(${signature}) {\n  return ${target}(${args.join(', ')})\n}`,
    lang: 'ts',
  }
}

function withDefaults(name, params, oldParams, method) {
  const required = new Set((oldParams ?? []).map((p) => p.name))
  const signature = params.map((p) => {
    const type = p.type ? `: ${p.type}` : ''
    if (required.has(p.name) || p.optional || p.hasDefault || p.rest) return `${p.name}${p.optional ? '?' : ''}${type}`
    if (/options|opts|config/i.test(p.name) || /Options|Config/.test(p.type ?? '')) return `${p.name}${type} = {}`
    if (p.type === 'boolean') return `${p.name}${type} = false`
    if (p.type === 'number') return `${p.name}${type} = 0`
    return `${p.name}?${type}`
  })
  return `${method ? '' : 'export function '}${name}(${signature.join(', ')})`
}

/** Add `field: <value of replacement>` to the new response literal. */
function aliasInResponse(line, field, replacement) {
  const open = line?.indexOf('{') ?? -1
  if (open === -1) return null
  const close = findClosing(line, open)
  if (close === -1) return null
  const entry = objectEntries(line.slice(open + 1, close)).find((e) => e.key === replacement)
  if (!entry) return null
  return `${line.slice(0, open + 1)} /* deprecated alias */ ${field}: ${entry.value},${line.slice(open + 1)}`
}

const sentinel = (type = '') =>
  /uuid/i.test(type) ? "'00000000-0000-0000-0000-000000000000'" : /int|numeric|decimal|float|double|real/i.test(type) ? '0' : /bool/i.test(type) ? 'false' : /time|date/i.test(type) ? 'now()' : "''"

const sqlType = (type) => ({ String: 'text', Int: 'integer', BigInt: 'bigint', Float: 'double precision', Decimal: 'numeric', Boolean: 'boolean', DateTime: 'timestamptz' })[type] ?? type ?? 'text'

function schemaFix(f) {
  const op = f.meta.op
  const { table, column, newName } = op
  switch (op.kind) {
    case 'rename-column':
      if (op.codeOnly) return { title: `Update queries from ${code(op.field)} to ${code(op.newField)}`, detail: 'The database column is unchanged, so this is a code-only migration.' }
      return {
        title: `Use expand/contract to rename ${code(`${table}.${column}`)}`,
        detail: 'Keep both columns for one release so the old app version keeps working during the rollout.',
        code: `-- Release 1: expand and backfill\nALTER TABLE ${table} ADD COLUMN ${newName} text;\nUPDATE ${table} SET ${newName} = ${column};\n-- App writes both columns and reads ${newName}\n-- Release 2: contract\n-- ALTER TABLE ${table} DROP COLUMN ${column};`,
        lang: 'sql',
      }
    case 'drop-column':
      return {
        title: `Defer dropping ${code(`${table}.${column}`)}`,
        detail: 'Ship code that no longer reads it first, then drop it in a later migration.',
        code: `pg_dump --data-only --table=${table} "$DATABASE_URL" > ${table}_before_drop.sql`,
        lang: 'bash',
      }
    case 'drop-table':
      return {
        title: `Remove every reader before dropping ${code(table)}`,
        detail: 'Take a backup, deploy code that no longer queries the table, then drop it in a follow-up release.',
        code: `pg_dump --table=${table} "$DATABASE_URL" > ${table}_backup.sql`,
        lang: 'bash',
      }
    case 'add-required':
      return {
        title: `Add ${code(`${table}.${column}`)} as nullable, backfill, then enforce`,
        detail: `A NOT NULL column without a default cannot be added to a table that has rows.${/uuid/i.test(sqlType(op.type)) ? ' Backfill each row with its real owner; the all-zero UUID is only a stand-in.' : ''}`,
        code: `-- Release 1: add as nullable and backfill\nALTER TABLE ${table} ADD COLUMN ${column} ${sqlType(op.type)};\nUPDATE ${table} SET ${column} = ${sentinel(sqlType(op.type))} WHERE ${column} IS NULL;\n-- Release 2: enforce, once every writer sets ${column}\n-- ALTER TABLE ${table} ALTER COLUMN ${column} SET NOT NULL;`,
        lang: 'sql',
      }
    case 'type-change': {
      if (!op.rescale) return { title: `Migrate ${code(`${table}.${column}`)} through a new column`, detail: `Add a ${op.type} column, backfill, switch readers, then drop the old one to avoid a long table rewrite.` }
      const next = `${column}_${op.rescale.factor === 100 && op.rescale.operator === '×' ? 'cents' : 'v2'}`
      return {
        title: `Introduce ${code(next)} instead of rescaling ${code(column)} in place`,
        detail: `In-place unit changes silently corrupt every reader that has not been updated. With ${code(column)} left unchanged, no conversion is needed in application code.`,
        code: `ALTER TABLE ${table} ADD COLUMN ${next} ${op.type};\nUPDATE ${table} SET ${next} = (${column} ${op.rescale.operator === '×' ? '*' : '/'} ${op.rescale.factor})::${op.type};\n-- Move readers to ${next}, then drop ${column} in a later release`,
        lang: 'sql',
      }
    }
    case 'rename-table':
      return { title: `Keep a view named ${code(table)} during rollout`, detail: 'Old app instances can keep reading through the view.', code: `CREATE VIEW ${table} AS SELECT * FROM ${newName};`, lang: 'sql' }
    case 'create-index':
      return {
        title: `Create the ${code(table)} index concurrently`,
        detail: 'Run it outside a transaction (in Prisma, give it its own migration file).',
        code: `${op.statement.replace(/^CREATE\s+(UNIQUE\s+)?INDEX\s+/i, (_, unique) => `CREATE ${unique ?? ''}INDEX CONCURRENTLY `)};`,
        lang: 'sql',
      }
    case 'set-not-null':
      return { title: `Backfill ${code(`${table}.${column}`)} before SET NOT NULL`, detail: 'Count NULL rows first; the migration fails if any exist.', code: `SELECT count(*) FROM ${table} WHERE ${column} IS NULL;`, lang: 'sql' }
    case 'full-delete':
    case 'full-update':
    case 'truncate':
      return { title: `Scope the destructive statement on ${code(table)}`, detail: 'Add a WHERE clause, batch it, and take a backup first.' }
    default:
      return { title: `Verify: ${f.title}`, detail: f.detail }
  }
}

function fixFor(f, analyses) {
  const meta = f.meta
  const symbol = meta.member ? `${meta.owner}.${meta.name}` : meta.name
  const python = f.file?.endsWith('.py')
  switch (f.rule) {
    case 'schema-drop-enum-value':
      return {
        title: `Move rows off ${code(`${meta.enumName}.${meta.value}`)} before removing it`,
        detail: 'Stop writing the value, backfill existing rows, then drop it in a later migration.',
      }
    case 'component-props-removed':
      return {
        title: `Keep accepting ${meta.props.map(code).join(', ')} on ${code(`<${meta.name}>`)}, or update every usage`,
        detail: 'TypeScript rejects the old prop at build time; plain JSX ignores it and renders without the value.',
      }
    case 'secret-file-committed':
      return {
        title: 'Rotate the leaked secrets and remove the file',
        detail: 'Deleting the file in a later commit does not remove it from history.',
        code: `git rm --cached ${f.file}\necho '${f.file.split('/').pop()}' >> .gitignore`,
        lang: 'bash',
      }
    case 'method-removed':
      return meta.replacement
        ? {
            title: `Keep ${code(symbol)} as a deprecated alias of ${code(meta.replacement)}`,
            detail: 'Remove it once every caller has migrated.',
            ...(python ? {} : { code: `/** @deprecated Use ${meta.replacement}. */\n${meta.name}(...args: Parameters<${meta.owner}['${meta.replacement}']>) {\n  return this.${meta.replacement}(...args)\n}`, lang: 'ts' }),
          }
        : { title: `Restore ${code(symbol)} or migrate its callers first`, detail: 'Removing a public method breaks every caller.' }
    case 'export-renamed':
      return { title: `Keep ${code(meta.name)} as a deprecated wrapper for ${code(meta.replacement)}`, detail: 'Remove it once every importer has migrated.', ...compatibilityWrapper(meta.name, meta.replacement, meta.oldParams, meta.newParams) }
    case 'export-removed':
      return { title: `Restore ${code(meta.name)} or migrate its importers first`, detail: 'Removing an export is a breaking change for every consumer.' }
    case 'signature-required-param':
      return {
        title: `Make the new ${code(symbol)} parameter optional`, detail: 'Existing callers keep working while they migrate.',
        ...(python ? {} : { code: withDefaults(meta.name, meta.newParams, meta.oldParams, meta.member), lang: 'ts' }),
      }
    case 'signature-reordered':
      return { title: `Restore the parameter order of ${code(symbol)}`, detail: 'Positional callers silently pass the wrong values.' }
    case 'signature-param-removed':
    case 'signature-type-changed':
      return { title: `Update every ${code(`${symbol}()`)} caller`, detail: f.detail }
    case 'sync-to-async':
      return { title: `Await ${code(`${symbol}()`)} at every call site`, detail: 'A missing await turns results and errors into pending promises.' }
    case 'type-shape-changed':
      return { title: `Update producers and consumers of ${code(meta.name)}`, detail: f.detail }
    case 'route-removed': {
      const old = f.subject.key
      if (!meta.replacement) return { title: `Restore ${code(old)} until callers are gone`, detail: 'Ship the client changes first, then remove the endpoint in a follow-up.' }
      const [method, path] = meta.replacement.split(' ')
      const receiver = f.before?.match(/([\w$]+)\s*\.\s*\w+\s*\(/)?.[1] ?? 'router'
      return {
        title: `Alias ${code(old)} to ${code(meta.replacement)}`,
        detail: 'Register this before the new route. Check the request contract too: the new handler may expect different fields.',
        code: `${receiver}.${method.toLowerCase()}('${old.split(' ')[1]}', (req, res, next) => {\n  req.url = '${path}'\n  next()\n})`,
        lang: 'ts',
      }
    }
    case 'response-field-removed': {
      const aliased = meta.replacement ? aliasInResponse(f.after, meta.field, meta.replacement) : null
      return {
        title: `Keep ${code(meta.field)} in the ${code(f.subject.key)} response`,
        detail: meta.replacement ? `Send both ${code(meta.field)} and ${code(meta.replacement)} for one release.` : 'Restore the field until no client reads it.',
        code: aliased ?? undefined,
        lang: 'ts',
      }
    }
    case 'request-field-renamed':
      return { title: `Accept legacy ${code(meta.field)} on ${code(f.subject.key)}`, detail: `Fall back to ${code(meta.field)} until clients send ${code(meta.replacement)}.`, code: `const ${meta.replacement} = req.${meta.location}.${meta.replacement} ?? req.${meta.location}.${meta.field} // legacy clients`, lang: 'ts' }
    case 'request-field-required':
      return {
        title: `Do not require ${code(meta.field)} until clients send it`,
        detail: /idempotency/i.test(meta.field) ? 'A server-side fallback avoids the 400, but only client-generated keys actually prevent double charges.' : 'Default it server-side or ship client changes first.',
        code: /(id|key)$/i.test(meta.field) ? `const ${meta.field} = req.${meta.location}.${meta.field} ?? crypto.randomUUID()` : undefined,
        lang: 'ts',
      }
    case 'auth-removed':
      return { title: `Restore ${meta.middleware.map(code).join(', ')} on ${code(f.subject.key)}`, detail: 'This endpoint is currently open to the internet.', code: f.before, lang: 'ts' }
    case 'auth-added':
      return { title: `Confirm every ${code(f.subject.key)} caller authenticates`, detail: 'Anonymous integrations will start receiving 401.' }
    case 'ownership-scope-removed': {
      const access = analyses.flatMap((a) => a.old.db).find((d) => d.table === meta.table && meta.keys.every((k) => d.whereKeys.includes(k)))
      return { title: `Scope ${code(meta.table)} reads by ${meta.keys.map(code).join(', ')} again`, detail: 'Without the owner filter, ids are enough to read other users’ records.', code: access?.snippet, lang: 'ts' }
    }
    case 'query-filter-added':
      return { title: `Backfill ${meta.keys.map(code).join(', ')} before filtering ${code(meta.table)}`, detail: 'Rows without the new column value vanish from API responses.' }
    case 'auth-transport-changed':
      return meta.to === 'cookie'
        ? { title: `Accept both Bearer and ${code(meta.cookie)} cookie during migration`, detail: 'Then add CSRF protection for cookie-authenticated writes.', code: `const token = req.cookies?.${meta.cookie} ?? req.headers.authorization?.replace(/^Bearer\\s+/i, '')`, lang: 'ts' }
        : { title: 'Keep accepting cookie sessions while clients move to headers', detail: 'Browser users are signed out otherwise.' }
    case 'cookie-parser-missing':
      return { title: `Register ${code('cookie-parser')} before the routers`, detail: `Add it in ${f.file}.`, code: "import cookieParser from 'cookie-parser'\n\napp.use(cookieParser())", lang: 'ts' }
    case 'env-renamed':
    case 'env-added':
      return {
        title: `Set ${code(meta.name)} in every environment before deploying`,
        detail: meta.from ? `Rotating from ${code(meta.from)} signs out all sessions unless you verify with both secrets for one token lifetime.` : 'Add it to .env examples, CI and every deploy target.',
        code: /SECRET|KEY|TOKEN/.test(meta.name) ? `echo "${meta.name}=$(openssl rand -base64 48)" >> .env` : `grep -q '^${meta.name}=' .env || echo '${meta.name}=' >> .env`,
        lang: 'bash',
      }
    case 'env-removed':
      return { title: `Remove ${code(meta.name)} after rollout`, detail: 'Keep it until the previous version is fully drained.' }
    case 'token-ttl-changed':
      return { title: `Verify clients refresh before a ${meta.after} lifetime ships`, detail: 'Every client needs a refresh flow that handles 401s gracefully.' }
    case 'dependency-major':
    case 'dependency-downgrade':
      return { title: `Review ${code(meta.name)} ${meta.to} changes`, detail: 'Read the migration notes and run the suites that exercise this library.', code: `npm ls ${meta.name} && npm test`, lang: 'bash' }
    case 'dependency-removed':
      return { title: `Confirm nothing imports ${code(meta.name)}`, detail: 'Search the whole workspace, including scripts and tests.', code: `grep -rnE "(from|require\\()\\s*['\\"]${meta.name}['\\"/]" --include=*.{js,ts,tsx,jsx} .`, lang: 'bash' }
    case 'dependency-added':
      return { title: `Vet the new ${code(meta.name)} dependency`, detail: 'Check maintenance, license and install scripts.', code: `npm view ${meta.name} license time.modified scripts`, lang: 'bash' }
    case 'schema-without-migration':
      return { title: 'Generate and commit a migration', detail: 'Review the SQL it produces before merging.', code: 'npx prisma migrate dev --name sync_schema --create-only', lang: 'bash' }
    case 'table-without-migration': {
      const model = pascal(meta.table)
      const uses = analyses.flatMap((a) => a.next.db).filter((d) => d.table === meta.table)
      const keys = [...new Set(uses.flatMap((d) => d.fields))].filter((k) => k !== 'id')
      const unique = new Set(uses.filter((d) => d.op.startsWith('findUnique')).flatMap((d) => d.whereKeys))
      const relation = keys.includes('user') && keys.includes('userId')
      const columns = keys.filter((k) => !(relation && k === 'user')).map((k) => `  ${k.padEnd(14)}${/At$/.test(k) ? 'DateTime' : 'String'}${unique.has(k) ? ' @unique' : ''}`)
      if (relation) columns.push('  user          User     @relation(fields: [userId], references: [id])')
      return {
        title: `Add a migration for ${code(meta.table)}`,
        detail: 'Fields inferred from the queries in this diff; adjust types and add any back-relation.',
        code: `model ${model} {\n  id            String   @id @default(cuid())\n${columns.join('\n')}\n  createdAt     DateTime @default(now())\n}\n\n// npx prisma migrate dev --name add_${tableKey(meta.table)}`,
        lang: 'prisma',
      }
    }
    case 'response-units-changed': {
      const { column, rescale } = meta
      const operator = rescale.operator === '×' ? '/' : '*'
      const line = f.after?.replace(new RegExp(`(\\b${column}\\s*:\\s*)([^,}()]+(?:\\([^()]*\\))?)`), `$1$2 ${operator} ${rescale.factor}`)
      return {
        title: `If ${code(column)} stays rescaled, convert it at the API boundary`,
        detail: `Skip this when ${code(column)} is left unchanged in the database: converting twice is just as wrong. Or version the endpoint and update every client at once.`,
        code: line !== f.after ? line : undefined,
        lang: 'ts',
      }
    }
    case 'rate-limit-removed':
    case 'validation-removed':
      return { title: `Restore middleware on ${code(f.subject.key)}`, detail: f.detail, code: f.before, lang: 'ts' }
    case 'secret-committed':
      return { title: 'Rotate the leaked credential now', detail: 'Revoke it with the provider, then purge it from git history.' }
    case 'hardcoded-secret':
      return { title: 'Move the credential into the environment', detail: f.detail }
    case 'jwt-verification-removed':
      return { title: 'Restore signature verification', detail: f.detail, code: f.before, lang: 'ts' }
    case 'sql-injection':
      return { title: 'Bind user input as query parameters', detail: f.detail, code: "await db.query('SELECT * FROM users WHERE id = $1', [req.params.id])", lang: 'ts' }
    case 'stale-import':
    case 'stale-call':
      return { title: f.title.replace(' still imports ', ': stop importing '), detail: f.detail }
    case 'file-moved':
      return { title: `Leave a re-export at ${code(meta.from)}`, detail: 'Remove it once every importer points at the new path.', code: `// ${meta.from}\nexport * from '${relativePath(dirname(meta.from), stripExt(f.file))}'`, lang: 'ts' }
    case 'file-deleted':
      return { title: `Migrate importers of ${code(f.file)}`, detail: f.detail }
    case 'no-tests':
      return { title: 'Commit the generated regression tests', detail: 'The Tests tab has Vitest and Playwright suites tailored to this diff.' }
    default:
      return f.meta.op ? schemaFix(f) : { title: `Review: ${f.title}`, detail: f.detail }
  }
}

const priorityOf = (f) => (f.severity === 'critical' ? 'blocker' : f.severity === 'high' || (f.severity === 'medium' && f.breaking) ? 'required' : 'recommended')
export const PRIORITY_RANK = { blocker: 2, required: 1, recommended: 0 }

export function buildFixes({ findings, consumers, analyses }) {
  return findings
    .filter((f) => f.severity !== 'info' || f.rule === 'no-tests')
    .filter((f) => f.rule !== 'file-deleted')
    .map((f) => {
      const fix = fixFor(f, analyses)
      const callers = consumers.flatMap((c) => {
        const reason = c.reasons.find((r) => r.findingId === f.id && r.broken)
        return reason ? [{ path: c.path, line: reason.line }] : []
      })
      return { id: `fix-${f.id}`, findingId: f.id, priority: priorityOf(f), severity: f.severity, category: f.category, file: f.file, line: f.line, consumers: callers, ...fix }
    })
    .sort((a, b) => PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority] || SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])
}
