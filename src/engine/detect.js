import { isGeneratedFile, isTestPath, segmentsOf } from './diff.js'
import {
  emptySymbols, extractSide, findCallSites, formatParams, nextRoutePath, requiredParams,
} from './extract.js'
import {
  basename, columnKey, importResolvesTo, pairRenames, routeKey, splitTopLevel, tableKey,
} from './lex.js'
import { mergeOperations, prismaEnums, prismaModels, prismaOperations, removedEnumValues, sqlOperations, sqlStatements } from './schema.js'

export const AUTH_MIDDLEWARE = /auth|guard|protect|session|jwt|permission|require(user|login|admin|role)|is(admin|logged)|login_required|current_user/i
const RATE_LIMIT = /rate.?limit|throttle/i
const VALIDATION = /valid|schema|sanitize|csrf/i
const OWNER_KEY = /^(user|owner|tenant|org|organization|account|team|workspace|customer|merchant)_?id$/i

const code = (value) => `\`${value}\``
const list = (values) => values.map(code).join(', ')
const unique = (values) => [...new Set(values)]

export function analyzeFile(file) {
  const fresh = file.status === 'added' || file.status === 'snippet'
  if (file.status !== 'snippet' && isGeneratedFile(file)) return { file, old: emptySymbols(), next: emptySymbols(), added: [], removed: [], isTest: false, isGenerated: true }
  return {
    file,
    old: fresh ? emptySymbols() : extractSide(segmentsOf(file, 'old'), file.oldPath, file.language),
    next: file.status === 'deleted' ? emptySymbols() : extractSide(segmentsOf(file, 'new'), file.path, file.language),
    added: file.hunks.flatMap((h) => h.lines.filter((l) => l.type === '+').map((l) => ({ text: l.text, no: l.newNo, changed: true }))),
    removed: file.hunks.flatMap((h) => h.lines.filter((l) => l.type === '-').map((l) => ({ text: l.text, no: l.oldNo, changed: true }))),
    isTest: isTestPath(file.path),
  }
}

/** Prefix router paths with `app.use('/prefix', router)` mounts found in the diff or context. */
export function applyMounts(analyses, sources) {
  const all = [...sources, ...analyses.map((a) => ({ path: a.file.path, symbols: a.next }))]
  for (const source of all) {
    for (const mount of source.symbols.mounts) {
      const imported = source.symbols.imports.find((i) => i.defaultName === mount.ident || i.names.some((n) => n.alias === mount.ident))
      for (const analysis of analyses) {
        const local = analysis.file.path === source.path
        if (!local && !(imported && importResolvesTo(imported.source, source.path, analysis.file.path))) continue
        for (const side of [analysis.old, analysis.next]) {
          const renamed = new Map()
          for (const route of side.routes) {
            if (local && route.receiver !== mount.ident) continue
            if (route.path === mount.prefix || route.path.startsWith(`${mount.prefix}/`)) continue
            const before = route.key
            route.path = `${mount.prefix.replace(/\/$/, '')}${route.path === '/' ? '' : route.path}`
            route.key = routeKey(route.method, route.path)
            renamed.set(before, route.key)
          }
          for (const item of [...side.responses, ...side.requests, ...side.db]) if (renamed.has(item.route)) item.route = renamed.get(item.route)
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Exported symbols, function signatures and types
// ---------------------------------------------------------------------------

const byName = (items) => new Map([...items].reverse().map((item) => [item.name, item]))
/** Methods are keyed by their class, so `create` on two classes stays two functions. */
const byQualifiedName = (items) => new Map([...items].reverse().map((item) => [item.owner ? `${item.owner}.${item.name}` : item.name, item]))
const paramShape = (params) => params.map((p) => `${p.name}:${p.type}:${p.optional}:${p.hasDefault}:${p.rest}`).join('|')

/** Public methods that the diff removes or renames while their class stays. */
function detectRemovedMethods({ file, next, added }, oldFns, newFns, add) {
  const gone = new Map()
  for (const [id, fn] of oldFns) {
    if (!fn.method || !fn.owner || fn.hidden || fn.name === 'constructor' || newFns.has(id)) continue
    // Without the class on the new side, the whole class went away, which is reported as an export.
    if (!next.functions.some((f) => f.owner === fn.owner) && !next.exports.some((e) => e.name === fn.owner)) continue
    // Still declared in another form, for example turned into an arrow property.
    if (added.some((l) => new RegExp(`^\\s*(?:(?:public|static|readonly|async|override)\\s+)*${fn.name.replace(/\$/g, '\\$')}\\s*[=:(<]`).test(l.text))) continue
    gone.set(fn.owner, [...(gone.get(fn.owner) ?? []), fn])
  }
  for (const [owner, methods] of gone) {
    const introduced = [...newFns].filter(([id, f]) => f.owner === owner && !oldFns.has(id)).map(([, f]) => f.name)
    const renames = pairRenames(methods.map((f) => f.name), introduced)
    for (const fn of methods) {
      const target = renames.get(fn.name) ?? null
      add({
        rule: 'method-removed', severity: 'high', category: 'api', breaking: true,
        title: target ? `Method ${code(`${owner}.${fn.name}`)} renamed to ${code(target)}` : `Method ${code(`${owner}.${fn.name}`)} removed`,
        detail: `Every ${code(`.${fn.name}()`)} call on ${code(owner)} stops working.`,
        file: file.path, line: fn.line, side: 'old', before: fn.text, after: null,
        subject: { type: 'symbol', file: file.path, name: fn.name }, meta: { name: fn.name, owner, member: true, replacement: target },
      })
    }
  }
}

/**
 * Destructured parameters are compared by the keys they read, not by their source text:
 * adding a key is not the same as dropping the parameter.
 */
function alignPatterns(before, after, component) {
  const isPattern = (p) => p?.name.startsWith('{')
  const entries = (p) => splitTopLevel(p.name.slice(1, -1)).map((part) => part.trim()).filter(Boolean)
  const keys = (parts) => parts.filter((part) => !part.startsWith('...')).map((part) => part.match(/^[\w$]+/)?.[0]).filter(Boolean)
  const removedKeys = []
  const addedKeys = []
  const params = after.map((p, i) => {
    const previous = before[i]
    if (!isPattern(p) || !isPattern(previous)) return p
    const oldKeys = keys(entries(previous))
    const newKeys = keys(entries(p))
    // A rest element still receives whatever is no longer named. A named type such as a framework's
    // request context belongs to someone else, so reading less of it breaks no caller.
    const ownContract = component || !previous.type || previous.type.startsWith('{')
    if (ownContract && !entries(p).some((part) => part.startsWith('...'))) removedKeys.push(...oldKeys.filter((k) => !newKeys.includes(k)))
    addedKeys.push(...newKeys.filter((k) => !oldKeys.includes(k)))
    const inline = previous.type?.startsWith('{') || p.type?.startsWith('{')
    return { ...p, name: previous.name, type: inline ? previous.type : p.type }
  })
  return { params, removedKeys, addedKeys }
}

function detectSymbols(analysis, add) {
  const { file, old, next } = analysis
  if (!['js', 'python'].includes(file.language) || file.status === 'added' || file.status === 'snippet') return
  // Migrations are run by the migration tool, not imported, so renaming one breaks no importer.
  if (file.status === 'renamed' && !/(^|\/)migrations?\//.test(file.path)) {
    add({
      rule: 'file-moved', severity: 'medium', category: 'api', breaking: true,
      title: `${code(basename(file.oldPath))} moved to ${code(file.path)}`,
      detail: `Imports of ${code(file.oldPath)} fail unless it re-exports from the new location.`,
      file: file.path, line: 1, subject: { type: 'file', file: file.path }, meta: { from: file.oldPath },
    })
  }
  const oldFns = byQualifiedName(old.functions)
  const newFns = byQualifiedName(next.functions)
  detectRemovedMethods(analysis, oldFns, newFns, add)
  const oldExports = byName(old.exports)
  const newExports = byName(next.exports)
  // A Next.js route handler is an export too; its removal is already reported as a removed route.
  const isHandler = (name) => nextRoutePath(file.path) && /^(GET|POST|PUT|PATCH|DELETE|HEAD)$/.test(name)
  const removed = [...oldExports.keys()].filter((name) => !newExports.has(name) && !isHandler(name))
  const added = [...newExports.keys()].filter((name) => !oldExports.has(name))
  const isType = (e) => e?.kind === 'type' || e?.kind === 'interface'
  const renames = pairRenames(removed, added)

  for (const name of removed) {
    let target = renames.get(name)
    if (target && isType(oldExports.get(name)) !== isType(newExports.get(target))) target = undefined
    const before = oldExports.get(name)
    const params = oldFns.get(name)?.params
    const nextParams = target ? newFns.get(target)?.params : undefined
    add({
      rule: target ? 'export-renamed' : 'export-removed',
      severity: 'high',
      category: 'api',
      breaking: true,
      title: target ? `Export ${code(name)} renamed to ${code(target)}` : `Export ${code(name)} removed`,
      detail: target
        ? `Importers of ${code(name)} fail to compile or get ${code('undefined')} at runtime.${params && nextParams && formatParams(params) !== formatParams(nextParams) ? ` The signature also changed from (${formatParams(params)}) to (${formatParams(nextParams)}).` : ''}`
        : `Any module importing ${code(name)} from ${code(basename(file.path))} will fail.`,
      file: file.path,
      line: before.line,
      side: 'old',
      before: before.text,
      after: target ? newExports.get(target).text : null,
      subject: { type: 'symbol', file: file.path, name },
      meta: { name, replacement: target ?? null, oldParams: params, newParams: nextParams },
    })
  }

  for (const [id, before] of oldFns) {
    const after = newFns.get(id)
    const { name } = before
    const member = !!(before.method && before.owner)
    const surface = member
      ? name !== 'constructor' && !before.hidden && !after?.hidden
      : before.exported || after?.exported || oldExports.has(name) || newExports.has(name)
    if (!after || !surface) continue
    const label = member ? id : name
    if (!before.changed && !after.changed) continue
    const asyncChanged = !!before.async !== !!after.async
    const component = !member && /\.(tsx|jsx)$/.test(file.path) && /^[A-Z]/.test(name)
    const { params, removedKeys, addedKeys } = alignPatterns(before.params, after.params, component)
    if (paramShape(before.params) === paramShape(params) && !asyncChanged && !removedKeys.length) continue

    const oldNames = before.params.map((p) => p.name)
    const newNames = params.map((p) => p.name)
    const positionalRename = (p, i) => !newNames.includes(p.name) && params[i] && !oldNames.includes(params[i].name) && params[i].type === p.type
    const dropped = before.params.filter((p, i) => !newNames.includes(p.name) && !positionalRename(p, i))
    const introduced = params.filter((p, i) => !oldNames.includes(p.name) && !(before.params[i] && positionalRename(before.params[i], i)))
    const shared = oldNames.filter((n) => newNames.includes(n))
    const reordered = shared.some((n, i) => newNames.filter((x) => oldNames.includes(x))[i] !== n)
    const retyped = params.filter((p) => before.params.some((q) => q.name === p.name && q.type && p.type && q.type !== p.type))
    const moreRequired = requiredParams(params).length > requiredParams(before.params).length
    const newlyRequired = requiredParams(params).filter((p) => !requiredParams(before.params).some((q) => q.name === p.name))

    let change = null
    if (component && removedKeys.length) {
      const renames = pairRenames(removedKeys, addedKeys, 0)
      change = {
        rule: 'component-props-removed', severity: 'high', breaking: true,
        title: removedKeys.length === 1 && renames.size
          ? `${code(`<${name}>`)} prop ${code(removedKeys[0])} replaced by ${code(renames.get(removedKeys[0]))}`
          : `${code(`<${name}>`)} no longer reads ${list(removedKeys)}`,
      }
    } else if (moreRequired) change = { rule: 'signature-required-param', severity: 'high', breaking: true, title: `${code(label)} now requires ${list(newlyRequired.map((p) => p.name))}` }
    else if (reordered) change = { rule: 'signature-reordered', severity: 'high', breaking: true, title: `${code(label)} parameters were reordered` }
    else if (dropped.length) change = { rule: 'signature-param-removed', severity: 'medium', breaking: true, title: `${code(label)} no longer accepts ${list(dropped.map((p) => p.name))}` }
    else if (removedKeys.length) change = { rule: 'signature-param-removed', severity: 'medium', breaking: true, title: `${code(label)} no longer reads ${list(removedKeys)}` }
    else if (retyped.length) change = { rule: 'signature-type-changed', severity: 'medium', breaking: true, title: `${code(label)} parameter types changed` }
    else if (introduced.length) change = { rule: 'signature-optional-param', severity: 'low', breaking: false, title: `${code(label)} accepts new optional ${list(introduced.map((p) => p.name))}` }

    const meta = {
      name, oldParams: before.params, newParams: after.params, required: requiredParams(after.params).length,
      ...(member ? { member, owner: before.owner, namedOwner: before.namedOwner } : {}),
      ...(removedKeys.length ? { props: removedKeys } : {}),
    }
    const shared_ = { category: 'api', file: file.path, line: after.line, before: before.text, after: after.text, subject: { type: 'symbol', file: file.path, name }, meta }
    if (change) {
      add({
        ...change,
        ...shared_,
        detail: `Signature changed from (${formatParams(before.params)}) to (${formatParams(after.params)}).${change.rule === 'signature-required-param' ? ' Existing callers pass too few arguments.' : ''}`,
      })
    }
    if (asyncChanged) {
      add({
        ...shared_,
        rule: after.async ? 'sync-to-async' : 'async-to-sync',
        severity: after.async ? 'high' : 'low',
        breaking: after.async,
        title: after.async ? `${code(label)} is now async` : `${code(label)} is no longer async`,
        detail: after.async ? 'Callers that use the return value synchronously now receive a Promise.' : 'Callers can stop awaiting it.',
      })
    }
  }

  const oldTypes = byName(old.types)
  const newTypes = byName(next.types)
  for (const [name, before] of oldTypes) {
    const after = newTypes.get(name)
    if (!after || !(before.exported || after.exported || before.kind === 'schema')) continue
    const removedFields = [...before.fields.keys()].filter((f) => !after.fields.has(f))
    const addedFields = [...after.fields.keys()].filter((f) => !before.fields.has(f))
    const fieldRenames = pairRenames(removedFields, addedFields)
    const requiredAdded = addedFields.filter((f) => !after.fields.get(f).optional && ![...fieldRenames.values()].includes(f))
    const tightened = [...before.fields.keys()].filter((f) => before.fields.get(f).optional && after.fields.get(f) && !after.fields.get(f).optional)
    const retyped = [...before.fields.keys()].filter((f) => after.fields.get(f) && after.fields.get(f).type !== before.fields.get(f).type)
    const parts = [
      ...removedFields.map((f) => (fieldRenames.has(f) ? `${code(f)} → ${code(fieldRenames.get(f))}` : `removed ${code(f)}`)),
      ...requiredAdded.map((f) => `new required ${code(f)}`),
      ...tightened.map((f) => `${code(f)} now required`),
      ...retyped.map((f) => `${code(f)}: ${before.fields.get(f).type} → ${after.fields.get(f).type}`),
    ]
    if (!parts.length) continue
    const request = before.kind === 'schema'
    add({
      rule: 'type-shape-changed',
      severity: request ? 'high' : 'medium',
      category: 'api',
      breaking: true,
      title: `${request ? 'Validation schema' : 'Type'} ${code(name)} changed shape`,
      detail: `${parts.join(', ')}. ${request ? 'Requests matching the old schema are rejected.' : 'Code constructing or reading this type must be updated.'}`,
      file: file.path,
      line: after.line,
      before: before.text,
      after: after.text,
      subject: { type: 'symbol', file: file.path, name },
      meta: { name, removed: removedFields, added: addedFields, required: requiredAdded },
    })
  }

  if (file.status === 'deleted' && oldExports.size) {
    add({
      rule: 'file-deleted', severity: 'info', category: 'api', breaking: true,
      title: `${code(basename(file.path))} deleted`, detail: `It exported ${list([...oldExports.keys()])}; every importer breaks.`,
      file: file.path, line: 1, side: 'old', subject: { type: 'file', file: file.path },
    })
  }
}

// ---------------------------------------------------------------------------
// HTTP routes, contracts and data scoping
// ---------------------------------------------------------------------------

function detectRoutes({ file, old, next }, add) {
  if (file.status === 'added' || file.status === 'snippet') {
    for (const route of next.routes) {
      const guarded = route.middleware.some((m) => AUTH_MIDDLEWARE.test(m))
      add({
        rule: 'route-added', severity: 'info', category: 'api', title: `New endpoint ${code(route.key)}`,
        detail: guarded ? `Protected by ${list(route.middleware)}.` : 'No auth middleware detected on this route.',
        file: file.path, line: route.line, after: route.text, subject: { type: 'route', key: route.key },
      })
    }
    return
  }
  const oldRoutes = new Map(old.routes.map((r) => [r.key, r]))
  const newRoutes = new Map(next.routes.map((r) => [r.key, r]))
  const removed = [...oldRoutes.keys()].filter((k) => !newRoutes.has(k))
  const added = [...newRoutes.keys()].filter((k) => !oldRoutes.has(k))

  const pathOf = (key) => key.slice(key.indexOf(' ') + 1)
  const methodOf = (key) => key.slice(0, key.indexOf(' '))
  const replacements = new Map()
  for (const key of removed) {
    const sameMethod = added.filter((a) => methodOf(a) === methodOf(key) && ![...replacements.values()].includes(a))
    const match = [...pairRenames([pathOf(key)], sameMethod.map(pathOf), 0.6).values()][0]
    const moved = added.find((a) => pathOf(a) === pathOf(key))
    if (match) replacements.set(key, `${methodOf(key)} ${match}`)
    else if (moved) replacements.set(key, moved)
  }

  for (const key of removed) {
    const route = oldRoutes.get(key)
    const replacement = replacements.get(key)
    const next_ = replacement ? newRoutes.get(replacement) : null
    const lostAuth = next_ && route.middleware.some((m) => AUTH_MIDDLEWARE.test(m)) && !next_.middleware.some((m) => AUTH_MIDDLEWARE.test(m))
    const methodChange = replacement && pathOf(replacement) === pathOf(key)
    add({
      rule: 'route-removed', severity: 'critical', category: 'api', breaking: true,
      title: methodChange ? `${code(key)} changed method to ${methodOf(replacement)}` : `Endpoint ${code(key)} removed`,
      detail: `Clients calling it receive 404${methodChange ? '/405' : ''}.${replacement && !methodChange ? ` Likely replaced by ${code(replacement)}.` : ''}${lostAuth ? ` The replacement no longer uses ${list(route.middleware)}.` : ''}`,
      file: file.path, line: route.line, side: 'old', before: route.text, after: next_?.text ?? null,
      subject: { type: 'route', key }, meta: { replacement, middleware: route.middleware },
    })
  }

  for (const key of added) {
    if ([...replacements.values()].includes(key)) continue
    const route = newRoutes.get(key)
    add({
      rule: 'route-added', severity: 'info', category: 'api', title: `New endpoint ${code(key)}`,
      detail: route.middleware.length ? `Middleware: ${list(route.middleware)}.` : 'No middleware detected on this route.',
      file: file.path, line: route.line, after: route.text, subject: { type: 'route', key },
    })
  }

  for (const [key, before] of oldRoutes) {
    const after = newRoutes.get(key)
    if (!after) continue
    const base = { file: file.path, subject: { type: 'route', key }, before: before.text, after: after.text }
    const lost = before.middleware.filter((m) => !after.middleware.includes(m))
    const gained = after.middleware.filter((m) => !before.middleware.includes(m))
    const lostAuth = lost.filter((m) => AUTH_MIDDLEWARE.test(m))
    if (lostAuth.length && !after.middleware.some((m) => AUTH_MIDDLEWARE.test(m))) {
      add({
        ...base, rule: 'auth-removed', severity: 'critical', category: 'security', line: after.line,
        title: `${code(key)} is now unauthenticated`,
        detail: `${list(lostAuth)} was removed. Anonymous requests reach the handler.`,
        meta: { middleware: lostAuth },
      })
    }
    if (lost.some((m) => RATE_LIMIT.test(m))) {
      add({ ...base, rule: 'rate-limit-removed', severity: 'high', category: 'security', line: after.line, title: `Rate limiting removed from ${code(key)}`, detail: 'The endpoint can now be brute-forced or flooded.', meta: { middleware: lost } })
    }
    if (lost.some((m) => VALIDATION.test(m) && !AUTH_MIDDLEWARE.test(m))) {
      add({ ...base, rule: 'validation-removed', severity: 'medium', category: 'security', line: after.line, title: `Input validation removed from ${code(key)}`, detail: `${list(lost)} no longer runs before the handler.`, meta: { middleware: lost } })
    }
    if (gained.some((m) => AUTH_MIDDLEWARE.test(m)) && !before.middleware.some((m) => AUTH_MIDDLEWARE.test(m))) {
      add({ ...base, rule: 'auth-added', severity: 'high', category: 'api', breaking: true, line: after.line, title: `${code(key)} now requires authentication`, detail: `${list(gained)} added. Anonymous clients receive 401.`, meta: { middleware: gained } })
    }

    detectResponses(key, old, next, base, add)
    detectRequestFields(key, old, next, base, add)
  }

  detectScoping(old, next, file, add)
}

function detectResponses(key, old, next, base, add) {
  const ok = (side) => side.responses.filter((r) => r.route === key && r.success)
  const before = ok(old)
  const after = ok(next)
  if (!before.length || !after.length || after.some((r) => r.opaque || r.spread) || before.some((r) => r.opaque)) return
  const oldKeys = unique(before.flatMap((r) => r.keys))
  const newKeys = unique(after.flatMap((r) => r.keys))
  const removed = oldKeys.filter((k) => !newKeys.includes(k))
  const added = newKeys.filter((k) => !oldKeys.includes(k))
  const renames = pairRenames(removed, added)
  for (const field of removed) {
    const replacement = renames.get(field) ?? null
    add({
      ...base, rule: 'response-field-removed', severity: 'high', category: 'api', breaking: true, line: after[0].line,
      title: `${code(key)} response no longer includes ${code(field)}`,
      detail: replacement ? `Replaced by ${code(replacement)}. Clients reading ${code(field)} get ${code('undefined')}.` : `Clients reading ${code(field)} get ${code('undefined')}.`,
      before: before.find((r) => r.keys.includes(field))?.text ?? base.before,
      after: after[0].text,
      meta: { field, replacement, fields: newKeys },
    })
  }
  const extra = added.filter((k) => ![...renames.values()].includes(k))
  if (extra.length) add({ ...base, rule: 'response-field-added', severity: 'info', category: 'api', line: after[0].line, title: `${code(key)} response adds ${list(extra)}`, detail: 'Additive change; safe for tolerant clients.', meta: { fields: extra } })
}

function detectRequestFields(key, old, next, base, add) {
  const fields = (side) => new Map(side.requests.filter((r) => r.route === key).map((r) => [r.field, r]))
  const before = fields(old)
  const after = fields(next)
  if (!after.size) return
  const removed = [...before.keys()].filter((f) => !after.has(f))
  const added = [...after.keys()].filter((f) => !before.has(f))
  const renames = pairRenames(removed, added)
  for (const field of removed) {
    const replacement = renames.get(field)
    if (replacement) {
      const target = after.get(replacement)
      add({
        ...base, rule: 'request-field-renamed', severity: 'high', category: 'api', breaking: true, line: target.line,
        title: `${code(key)} expects ${code(replacement)} instead of ${code(field)}`,
        detail: target.validated ? `Requests that still send ${code(field)} fail the new ${code(`!${replacement}`)} check and are rejected.` : `The server ignores ${code(field)}; clients must send ${code(replacement)}.`,
        before: before.get(field).text, after: target.text, meta: { field, replacement, location: target.source },
      })
    } else {
      add({ ...base, rule: 'request-field-removed', severity: 'low', category: 'api', line: before.get(field).line, side: 'old', title: `${code(key)} no longer reads ${code(field)}`, detail: 'Values sent by clients are silently ignored.', before: before.get(field).text, after: null, meta: { field } })
    }
  }
  for (const field of added) {
    if ([...renames.values()].includes(field)) continue
    const target = after.get(field)
    if (target.validated && !target.hasDefault) {
      add({ ...base, rule: 'request-field-required', severity: 'high', category: 'api', breaking: true, line: target.line, title: `${code(key)} now requires ${code(field)}`, detail: `Requests without ${code(field)} are rejected by the new validation.`, before: null, after: target.text, meta: { field, location: target.source } })
    }
  }
}

function detectScoping(old, next, file, add) {
  const keys = unique([...old.db.map((d) => d.route), ...next.db.map((d) => d.route)])
  for (const route of keys) {
    const where = (side, table) => side.db.filter((d) => d.route === route && tableKey(d.table) === table && d.kind !== 'write')
    const tables = unique(old.db.filter((d) => d.route === route && d.kind !== 'write').map((d) => tableKey(d.table)))
    for (const table of tables) {
      const before = where(old, table)
      const after = where(next, table)
      if (!after.length) continue
      const ownerBefore = unique(before.flatMap((d) => d.whereKeys).filter((k) => OWNER_KEY.test(k)))
      const ownerAfter = unique(after.flatMap((d) => d.whereKeys).filter((k) => OWNER_KEY.test(k)))
      const lost = ownerBefore.filter((k) => !ownerAfter.some((a) => columnKey(a) === columnKey(k)))
      const gained = ownerAfter.filter((k) => !ownerBefore.some((b) => columnKey(b) === columnKey(k)))
      const subject = route ? { type: 'route', key: route } : { type: 'table', table: after[0].table }
      if (lost.length) {
        add({
          rule: 'ownership-scope-removed', severity: 'critical', category: 'security',
          title: `${route ? code(route) : code(basename(file.path))} no longer scopes ${code(after[0].table)} by ${list(lost)}`,
          detail: `The ${code(lost.join(', '))} filter was dropped from the query, so any record can be fetched by id (IDOR).`,
          file: file.path, line: after[0].line, before: before[0].text, after: after[0].text, subject, meta: { keys: lost, table: after[0].table },
        })
      }
      if (gained.length) {
        add({
          rule: 'query-filter-added', severity: 'medium', category: 'data',
          title: `${route ? code(route) : code(basename(file.path))} now filters ${code(after[0].table)} by ${list(gained)}`,
          detail: `Rows without a matching ${code(gained.join(', '))} silently disappear from results until backfilled.`,
          file: file.path, line: after[0].line, before: before[0].text, after: after[0].text, subject, meta: { keys: gained, table: after[0].table },
        })
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Auth transport, environment, token lifetime
// ---------------------------------------------------------------------------

function detectAuthTransport({ file, old, next }, add, { sources, analyses }) {
  const has = (side, transport) => side.auth.some((a) => a.transport === transport)
  const guard = next.functions.find((f) => f.exported && AUTH_MIDDLEWARE.test(f.name))?.name
  const subject = { type: 'symbol', file: file.path, name: guard ?? basename(file.path) }
  let change = null
  if (has(old, 'header') && !has(next, 'header') && has(next, 'cookie') && !has(old, 'cookie')) change = { from: 'header', to: 'cookie' }
  if (has(old, 'cookie') && !has(next, 'cookie') && has(next, 'header') && !has(old, 'header')) change = { from: 'cookie', to: 'header' }
  if (!change) return
  const cookie = next.auth.find((a) => a.transport === 'cookie')?.name ?? old.auth.find((a) => a.transport === 'cookie')?.name
  const record = (change.to === 'cookie' ? next : old).auth.find((a) => a.transport === 'cookie')
  add({
    rule: 'auth-transport-changed', severity: 'high', category: 'security', breaking: true,
    title: change.to === 'cookie' ? `${code(guard ?? 'Auth')} now reads the ${code(cookie)} cookie instead of the Authorization header` : `${code(guard ?? 'Auth')} now reads the Authorization header instead of cookies`,
    detail: change.to === 'cookie'
      ? 'Bearer-token clients (mobile apps, service-to-service calls) get 401. Cookie auth also needs CSRF protection.'
      : 'Browser sessions relying on cookies get 401 until clients send a Bearer token.',
    file: file.path, line: record?.line ?? 1, side: change.to === 'cookie' ? 'new' : 'old',
    before: old.auth[0]?.text, after: next.auth[0]?.text,
    subject, meta: { ...change, cookie, guard },
  })

  const usesExpressCookies = change.to === 'cookie' && analyses.some((a) => a.added.some((l) => /\breq(uest)?\s*\??\.\s*(signed)?[cC]ookies\s*\??\./.test(l.text)))
  if (!usesExpressCookies) return
  const registers = [...analyses.map((a) => a.added.map((l) => l.text).join('\n')), ...sources.map((s) => s.content)].some((text) => /cookieParser\s*\(|fastifyCookie|@fastify\/cookie/.test(text))
  const app = sources.find((s) => /\bexpress\(\)/.test(s.content))
  if (registers || !app) return
  add({
    rule: 'cookie-parser-missing', severity: 'critical', category: 'config', breaking: true,
    title: `${code('cookieParser()')} is never registered`,
    detail: `${code(basename(app.path))} builds the Express app without cookie parsing, so ${code('req.cookies')} is undefined and every guarded request returns 401.`,
    side: 'context', file: app.path, line: app.content.split('\n').findIndex((l) => /\bexpress\(\)/.test(l)) + 1,
    before: app.content.split('\n').find((l) => /\bexpress\(\)/.test(l))?.trim(), after: null,
    subject: { type: 'file', file: app.path }, meta: { guard },
  })
}

export function configKeys(content) {
  const keys = new Set()
  for (const line of content.split('\n')) {
    const match = line.match(/^\s*(?:export\s+|ENV\s+|-\s+)?([A-Z_][A-Z0-9_]*)\s*[=:]/) ?? line.match(/^\s*-?\s*name:\s*["']?([A-Z_][A-Z0-9_]*)/)
    if (match) keys.add(match[1])
  }
  return keys
}

function detectEnvironment(analyses, sources, add) {
  const collect = (side) => {
    const found = new Map()
    for (const analysis of analyses) {
      if (analysis.isTest) continue
      for (const item of analysis[side].env) {
        const previous = found.get(item.name)
        if (!previous) found.set(item.name, { ...item, file: analysis.file.path })
        else previous.fallback &&= item.fallback
      }
    }
    return found
  }
  const before = collect('old')
  const after = collect('next')
  const added = [...after.keys()].filter((n) => !before.has(n))
  const removed = [...before.keys()].filter((n) => !after.has(n))
  const renames = pairRenames(removed, added, 0.5)

  const configs = [
    ...sources.filter((s) => s.language === 'config').map((s) => ({ path: s.path, keys: configKeys(s.content) })),
    ...analyses.filter((a) => a.file.language === 'config').map((a) => ({ path: a.file.path, keys: configKeys(a.added.map((l) => l.text).join('\n')) })),
  ]
  const declaredIn = (name) => configs.filter((c) => c.keys.has(name)).map((c) => c.path)
  const secretive = (name) => /SECRET|KEY|TOKEN|PASSWORD/.test(name)

  for (const [from, to] of renames) {
    const item = after.get(to)
    const declared = declaredIn(to)
    add({
      rule: 'env-renamed', severity: 'high', category: 'config', breaking: true,
      title: `${code(from)} replaced by ${code(to)}`,
      detail: `${declared.length ? `Declared in ${list(declared.map(basename))}.` : `No config file in the repo context declares ${code(to)}.`}${secretive(from) ? ' Anything signed or encrypted with the old secret stops verifying, which signs out every active session.' : ''}`,
      file: item.file, line: item.line, before: before.get(from).text, after: item.text,
      subject: { type: 'env', name: to }, meta: { from, to, name: to, required: !item.fallback, declared },
    })
  }
  for (const name of added) {
    if ([...renames.values()].includes(name)) continue
    const item = after.get(name)
    const declared = declaredIn(name)
    const missing = !item.fallback && !declared.length
    add({
      rule: 'env-added', severity: item.fallback ? 'low' : missing ? 'high' : 'medium', category: 'config', breaking: !item.fallback && missing,
      title: `${item.fallback ? 'Optional' : 'Required'} env var ${code(name)} introduced`,
      detail: item.fallback ? 'Has an inline fallback value.' : declared.length ? `Declared in ${list(declared.map(basename))}; confirm every environment sets it.` : 'Not declared in any config file in the repo context.',
      file: item.file, line: item.line, before: null, after: item.text,
      subject: { type: 'env', name }, meta: { name, required: !item.fallback, declared },
    })
  }
  for (const name of removed) {
    if (renames.has(name)) continue
    const item = before.get(name)
    add({
      rule: 'env-removed', severity: 'low', category: 'config', title: `${code(name)} is no longer read`, detail: 'Remove it from deployment config after rollout.',
      file: item.file, line: item.line, side: 'old', before: item.text, after: null, subject: { type: 'env', name }, meta: { name, from: name },
    })
  }
}

const durationSeconds = (value) => {
  const match = String(value).match(/^(\d+)\s*(ms|s|m|h|d|w|y)?$/)
  if (!match) return null
  return Number(match[1]) * { ms: 0.001, s: 1, m: 60, h: 3600, d: 86400, w: 604800, y: 31536000 }[match[2] ?? 's']
}

function detectExpiry({ file, old, next }, add) {
  const resolve = (side) =>
    unique(side.expiries.map((e) => (/^['"`]/.test(e.raw) ? e.raw.slice(1, -1) : side.constants.find((c) => c.name === e.raw)?.value ?? e.raw)))
  const before = resolve(old)
  const after = resolve(next)
  if (!before.length || !after.length || before.join() === after.join()) return
  const shorter = durationSeconds(after[0]) !== null && durationSeconds(before[0]) !== null && durationSeconds(after[0]) < durationSeconds(before[0])
  const record = next.expiries[0]
  add({
    rule: 'token-ttl-changed', severity: 'medium', category: 'security', breaking: shorter,
    title: `Token lifetime changed ${before.join(', ')} → ${after.join(', ')}`,
    detail: shorter ? 'Sessions expire much sooner. Every client needs a working refresh flow before this ships.' : 'Longer-lived tokens widen the window for a stolen credential.',
    file: file.path, line: record.line, before: old.expiries[0].text, after: record.text,
    subject: { type: 'file', file: file.path }, meta: { before: before[0], after: after[0] },
  })
}

// ---------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------

const PACKAGE_META = new Set(['name', 'version', 'description', 'main', 'module', 'type', 'license', 'author', 'private', 'homepage', 'repository', 'node', 'npm', 'pnpm', 'yarn', 'packageManager', 'types', 'typings'])

function manifestEntries(file, side) {
  const requirements = /requirements[\w-]*\.txt$/.test(file.path)
  const entries = new Map()
  for (const segment of segmentsOf(file, side)) {
    // A stack, because `overrides` and friends nest objects whose closing brace must not end them.
    const sections = []
    for (const line of segment.lines) {
      if (requirements) {
        const match = line.text.match(/^\s*([A-Za-z0-9_.-]+)\s*(?:==|>=|~=)\s*([\w.*]+)/)
        if (match) entries.set(match[1].toLowerCase(), { version: match[2], line: line.no, text: line.text.trim() })
        continue
      }
      const open = line.text.match(/^\s*"([^"]+)"\s*:\s*\{\s*$/)
      if (open) sections.push(/dependencies$/i.test(open[1]) ? 'deps' : 'other')
      else if (/^\s*\}/.test(line.text)) sections.pop()
      const section = sections.includes('other') ? 'other' : (sections.at(-1) ?? null)
      const match = line.text.match(/^\s*"((?:@[\w.-]+\/)?[\w.-]+)"\s*:\s*"((?:[\^~>=<\s]*v?\d[\w.*+-]*|\*|latest|workspace:|file:|npm:|git)[^"]*)"\s*,?\s*$/)
      if (!match || section === 'other' || (section === null && PACKAGE_META.has(match[1]))) continue
      entries.set(match[1], { version: match[2], line: line.no, text: line.text.trim() })
    }
  }
  return entries
}

const semver = (version) => version.match(/(\d+)(?:\.(\d+))?/)?.slice(1).map((n) => Number(n ?? 0)) ?? null

function detectDependencies({ file }, add) {
  if (!/(^|\/)package\.json$|requirements[\w-]*\.txt$/.test(file.path) || file.status === 'snippet') return
  const before = manifestEntries(file, 'old')
  const after = manifestEntries(file, 'new')
  const base = (name) => ({ category: 'dependency', file: file.path, subject: { type: 'package', name } })
  for (const [name, next] of after) {
    const prev = before.get(name)
    if (!prev) {
      add({ ...base(name), rule: 'dependency-added', severity: 'low', title: `New dependency ${code(name)} ${next.version}`, detail: 'Review its license, maintenance and transitive footprint.', line: next.line, before: null, after: next.text, meta: { name, to: next.version } })
      continue
    }
    if (prev.version === next.version) continue
    const a = semver(prev.version)
    const b = semver(next.version)
    if (!a || !b) continue
    const breaking = a[0] !== b[0] || (a[0] === 0 && a[1] !== b[1])
    const downgrade = b[0] < a[0] || (b[0] === a[0] && b[1] < a[1])
    if (!breaking && !downgrade) continue
    add({
      ...base(name), rule: downgrade ? 'dependency-downgrade' : 'dependency-major', severity: 'medium', breaking: true,
      title: `${code(name)} ${downgrade ? 'downgraded' : 'major upgrade'} ${prev.version} → ${next.version}`,
      detail: downgrade ? 'Downgrades can remove APIs or reintroduce patched vulnerabilities.' : 'Semver major: read the changelog for removed or changed APIs before merging.',
      line: next.line, before: prev.text, after: next.text, meta: { name, from: prev.version, to: next.version },
    })
  }
  for (const [name, prev] of before) {
    if (!after.has(name)) add({ ...base(name), rule: 'dependency-removed', severity: 'medium', breaking: true, title: `Dependency ${code(name)} removed`, detail: 'Any remaining import of it fails at build or runtime.', line: prev.line, side: 'old', before: prev.text, after: null, meta: { name } })
  }
}

// ---------------------------------------------------------------------------
// Database schema
// ---------------------------------------------------------------------------

const RESCALE = (rescale) => (rescale ? ` and values are rescaled ${rescale.operator}${rescale.factor}` : '')

function schemaFinding(op) {
  const target = op.column ? `${op.table}.${op.column}` : op.table
  const specs = {
    'rename-column': op.codeOnly
      ? ['high', true, `ORM field ${code(`${op.model}.${op.field}`)} renamed to ${code(op.newField)}`, 'The column keeps its name, but every query using the old field name no longer type-checks.']
      : ['critical', true, `Column ${code(target)} renamed to ${code(op.newName)}`, 'Queries still using the old name fail. During a rolling deploy the running app breaks the moment the migration executes.'],
    'drop-column': ['critical', true, `Column ${code(target)} dropped`, 'Data is permanently deleted and any query referencing the column errors.'],
    'add-required': ['critical', true, `NOT NULL column ${code(target)} added without a default`, 'The migration fails on a non-empty table, and inserts that omit the column are rejected.'],
    'set-not-null': ['high', true, `${code(target)} becomes NOT NULL`, 'Fails if existing rows contain NULL; writers must always provide it.'],
    'type-change': ['high', true, `${code(target)} type changed to ${code(op.type)}`, `The column is rewritten${RESCALE(op.rescale)}. Readers expecting the old type${op.rescale ? ' or unit' : ''} get wrong results, and the table is locked while it rewrites.`],
    'drop-table': ['critical', true, `Table ${code(op.table)} dropped`, 'All rows are deleted and every query against it fails.'],
    'rename-table': ['critical', true, `Table ${code(op.table)} renamed to ${code(op.newName)}`, 'Queries against the old name fail immediately.'],
    truncate: ['critical', false, `${code(op.table)} is truncated`, 'Every row is deleted.'],
    'full-delete': ['critical', false, `DELETE without WHERE on ${code(op.table)}`, 'Every row is deleted.'],
    'full-update': ['high', false, `UPDATE without WHERE on ${code(op.table)}`, 'Every row is rewritten in one transaction.'],
    'create-index': op.concurrently
      ? ['info', false, `Index added on ${code(op.table)} concurrently`, 'Builds without blocking writes.']
      : ['medium', false, `Index on ${code(op.table)} is built without CONCURRENTLY`, 'Writes to the table block until the index finishes building.'],
    'drop-index': ['medium', false, `Index ${code(op.index)} dropped`, 'Queries relying on it may degrade to sequential scans.'],
    'add-constraint': ['medium', false, `Constraint added on ${code(op.column ? target : op.table)}`, 'The migration fails if existing rows violate it; new writes may be rejected.'],
    'drop-constraint': ['medium', false, `Constraint dropped from ${code(op.table)}`, 'Invalid data can now be written.'],
    'drop-default': ['medium', true, `Default removed from ${code(target)}`, 'Inserts that relied on the default now write NULL or fail.'],
    'drop-object': ['high', true, `${code(op.object)} dropped`, 'Anything referencing it fails.'],
    'create-table': ['info', false, `Table ${code(op.table)} created`, 'Additive change.'],
    'add-column': ['info', false, `Column ${code(target)} added`, 'Additive change.'],
  }
  const spec = specs[op.kind]
  if (!spec) return null
  const [severity, breaking, title, detail] = spec
  return {
    rule: `schema-${op.codeOnly ? 'field-renamed' : op.kind}`, severity, breaking, category: 'data', title, detail,
    file: op.file, line: op.line, side: op.side ?? 'new', before: op.statement, after: null,
    subject: { type: 'table', table: op.table ?? op.object ?? op.index, column: op.column }, meta: { op },
  }
}

function detectSchema(analyses, add, { sources }) {
  const sqlOps = []
  const prismaOps = []
  const enumChanges = []
  let hasMigration = false
  for (const analysis of analyses) {
    const { file, added } = analysis
    if (file.language === 'sql') {
      hasMigration = true
      sqlOps.push(...sqlStatements(added).flatMap(sqlOperations).map((op) => ({ ...op, file: file.path })))
    } else if (file.language === 'js' && !analysis.isTest) {
      const embedded = added.filter((l) => /['"`]\s*(ALTER|DROP|TRUNCATE)\s+(TABLE|INDEX)/i.test(l.text))
      for (const line of embedded) {
        const statement = line.text.match(/['"`]\s*((?:ALTER|DROP|TRUNCATE)\s[^'"`]+)/i)?.[1]
        if (statement) sqlOps.push(...sqlOperations({ text: statement.replace(/;\s*$/, ''), line: line.no }).map((op) => ({ ...op, file: file.path })))
      }
    } else if (file.language === 'prisma') {
      const models = prismaModels(segmentsOf(file, 'old'))
      const ops = prismaOperations(models, prismaModels(segmentsOf(file, 'new')))
      prismaOps.push(...ops.map((op) => ({ ...op, file: file.path })))
      for (const change of removedEnumValues(prismaEnums(segmentsOf(file, 'old')), prismaEnums(segmentsOf(file, 'new')))) {
        // Columns typed with the enum, plus the conventional names: `OrderStatus` is often `status`.
        const typed = [...models.values()].flatMap((m) => [...m.fields.values()].filter((f) => f.type === change.enumName).map((f) => f.name))
        const camel = change.enumName[0].toLowerCase() + change.enumName.slice(1)
        const lastWord = change.enumName.match(/[A-Z][a-z0-9]*$/)?.[0].toLowerCase() ?? camel
        enumChanges.push({ ...change, file: file.path, side: 'old', fields: unique([...typed, camel, lastWord]) })
      }
    }
  }
  const operations = mergeOperations(sqlOps, prismaOps)
  for (const op of operations) {
    const finding = schemaFinding(op)
    if (finding) add(finding)
  }

  for (const { enumName, value, file, line, side, fields } of enumChanges) {
    add({
      rule: 'schema-drop-enum-value', severity: 'high', category: 'data', breaking: true,
      title: `Enum value ${code(`${enumName}.${value}`)} removed`,
      detail: 'The migration fails while any row still holds it, and code that writes it is rejected.',
      file, line, side, before: value, after: null, subject: { type: 'file', file }, meta: { enumName, value, fields },
    })
  }

  const unmigrated = [...prismaOps.filter((op) => op.kind !== 'add-constraint'), ...enumChanges]
  if (unmigrated.length && !hasMigration) {
    const { file, line, side = 'new' } = unmigrated[0]
    add({ rule: 'schema-without-migration', severity: 'medium', category: 'data', title: 'Schema changed without a migration', detail: 'Deploying this leaves the database out of sync with the ORM client.', file, line, side, subject: { type: 'file', file } })
  }

  // Tables that new code queries but nothing before it did, and no migration creates.
  const known = new Set([
    ...analyses.flatMap((a) => a.old.db.map((d) => tableKey(d.table))),
    ...sources.flatMap((s) => s.symbols.db.map((d) => tableKey(d.table))),
    ...operations.filter((op) => op.table).map((op) => tableKey(op.table)),
  ])
  const flagged = new Set()
  for (const analysis of analyses) {
    if (analysis.file.status === 'snippet' || analysis.isTest) continue
    for (const access of analysis.next.db) {
      const key = tableKey(access.table)
      if (access.via === 'sql' || known.has(key) || flagged.has(key) || !access.changed) continue
      flagged.add(key)
      const fields = unique(analysis.next.db.filter((d) => tableKey(d.table) === key).flatMap((d) => [...d.dataKeys, ...d.whereKeys]))
      add({
        rule: 'table-without-migration', severity: 'medium', category: 'data',
        title: `New table ${code(access.table)} has no migration in this diff`,
        detail: `${code(access.table)} is queried for the first time. If the model or table does not exist yet, these calls throw at runtime.`,
        file: analysis.file.path, line: access.line, before: null, after: access.text,
        subject: { type: 'table', table: access.table }, meta: { table: access.table, fields },
      })
    }
  }
  return operations
}

function detectUnitChanges(analyses, operations, add) {
  for (const op of operations.filter((o) => o.kind === 'type-change' && o.rescale)) {
    for (const analysis of analyses) {
      for (const route of analysis.next.routes) {
        const reads = analysis.next.db.some((d) => d.route === route.key && tableKey(d.table) === tableKey(op.table))
        const names = analysis.next.responses.filter((r) => r.route === route.key && r.success).flatMap((r) => [...r.keys, ...r.nested])
        const field = names.find((n) => columnKey(n) === columnKey(op.column))
        if (!reads || !field) continue
        const response = analysis.next.responses.find((r) => r.route === route.key && r.success)
        add({
          rule: 'response-units-changed', severity: 'high', category: 'data', breaking: true,
          title: `${code(route.key)} now returns ${code(field)} ${op.rescale.operator}${op.rescale.factor}`,
          detail: `The handler passes the rescaled ${code(`${op.table}.${op.column}`)} straight to clients, so displayed values are off by ${op.rescale.factor}×.`,
          file: analysis.file.path, line: response?.line ?? route.line, before: op.statement, after: response?.text,
          subject: { type: 'route', key: route.key }, meta: { column: field, table: op.table, rescale: op.rescale },
        })
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Security patterns, stale references inside the diff, hygiene
// ---------------------------------------------------------------------------

const PATTERNS = [
  { rule: 'secret-committed', severity: 'critical', pattern: /\b(sk_live_[A-Za-z0-9]{8,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|xox[baprs]-[A-Za-z0-9-]{10,})\b|-----BEGIN [A-Z ]*PRIVATE KEY-----/, title: 'Live credential committed', detail: 'Rotate it now; it stays in git history even after removal.' },
  { rule: 'tls-disabled', severity: 'critical', pattern: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0|\bverify\s*=\s*False\b/, title: 'TLS certificate verification disabled', detail: 'Connections are open to man-in-the-middle attacks.' },
  // A quoted value without spaces that mixes letters with digits or symbols; labels and regexes are excluded.
  { rule: 'hardcoded-secret', severity: 'high', pattern: /(password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key)\w*['"]?\s*[:=]\s*['"](?=[^'"\s]*[A-Za-z])(?=[^'"\s]*[\d!@#$%^&*])[^'"\s]{8,}['"]/i, exclude: /process\.env|example|change[_-]?me|placeholder|dummy|xxxx|test|\$\{|\(\?|\\[dwsb]|[=:]\s*['"](?:\^|https?:\/\/(?![^'"\/]*@)|\.{0,2}\/[a-z]|#[a-z])/i, title: 'Possible hard-coded credential', detail: 'Load secrets from the environment or a secret manager.' },
  { rule: 'command-injection', severity: 'critical', pattern: /(?<![\w$.])(?:child_process\.)?(?:exec|execSync)\s*\(\s*(?:`[^`]*\$\{\s*(?:req|request|ctx|params|query|body)\b|(['"])(?:(?!\1).)*\1\s*\+\s*(?:req|request|ctx|params|query|body)\b)/, title: 'Shell command built from request input', detail: 'Input such as `; rm -rf /` runs on the server. Use `execFile` with an argument array.' },
  { rule: 'command-injection', severity: 'high', pattern: /(?<![\w$.])(?:child_process\.)?(?:exec|execSync)\s*\(\s*(?:`[^`]*\$\{|(['"])(?:(?!\1).)*\1\s*\+\s*[A-Za-z_$])|\bos\.system\s*\(\s*f['"]|\bsubprocess\.\w+\s*\(\s*f['"].*shell\s*=\s*True/, title: 'Shell command built by string interpolation', detail: 'Any shell metacharacter in the value runs as a command. Pass arguments as an array, without a shell.' },
  { rule: 'reflected-xss', severity: 'high', pattern: /\bres(?:ponse)?(?:\.status\([^)]*\))?\.(?:send|write|end)\s*\(\s*`[^`]*<[^`]*\$\{\s*(?:req|request)\./, title: 'Request input written into HTML', detail: 'A crafted link runs script in the visitor’s browser. Escape the value or render it through a template.' },
  // Tagged templates such as $queryRaw`…` or sql`…` bind their values, so they are excluded.
  { rule: 'sql-injection', severity: 'critical', pattern: /(SELECT|INSERT|UPDATE|DELETE)\b[^`]*\$\{\s*(req|request|params|query|body)\b/i, exclude: /(\$queryRaw|\$executeRaw|\bsql)\s*(<[^`]*>)?\s*`/, title: 'SQL built by interpolating request input', detail: 'Any caller can rewrite the query. Use bound parameters instead of string interpolation.' },
  // Python f-strings: a SQL statement built anywhere, or anything interpolated straight into execute().
  { rule: 'sql-injection', severity: 'high', pattern: /(?<![\w$])[fF](['"]{1,3})\s*(?:SELECT\s.*\bFROM\b|INSERT\s+INTO\b|UPDATE\s.*\bSET\b|DELETE\s+FROM\b)(?:(?!\1).)*\{/, title: 'SQL built with an f-string', detail: 'Values are pasted into the query text. Pass them as parameters: `execute(sql, (value,))`.' },
  { rule: 'sql-injection', severity: 'high', pattern: /\.execute(?:many|script)?\s*\(\s*(?:text\s*\(\s*)?[fF](['"]{1,3})\s*(?:select|insert|update|delete|with)\b(?:(?!\1).)*\{/i, title: 'SQL built with an f-string', detail: 'Values are pasted into the query text. Pass them as parameters: `execute(sql, (value,))`.' },
  { rule: 'sql-injection', severity: 'high', pattern: /\$(queryRawUnsafe|executeRawUnsafe)\s*\(/, title: 'Raw unsafe query added', detail: 'The string runs as written. Pass values as bound parameters, or use `$queryRaw`.' },
  { rule: 'code-eval', severity: 'critical', pattern: /(?<![\w$.])eval\s*\(\s*(?:req|request|ctx)\./, title: 'Request input passed to eval', detail: 'Any caller can run code on the server. Parse the input instead of evaluating it.' },
  { rule: 'code-eval', severity: 'high', pattern: /(?<![\w$.])eval\s*\(|\bnew\s+Function\s*\(/, title: 'Dynamic code execution added', detail: 'eval / new Function on any external input is remote code execution.' },
  { rule: 'cors-wildcard', severity: 'high', pattern: /origin\s*:\s*['"]\*['"]|Access-Control-Allow-Origin['"]\s*,\s*['"]\*['"]/, title: 'CORS opened to every origin', detail: 'Any website can call this API from a user’s browser.' },
  { rule: 'sensitive-log', severity: 'medium', pattern: /console\.(log|info|debug|warn|error)\([^)]*\b(password|passwd|secret|apiKey|authorization|refreshToken|accessToken)\b/i, title: 'Credential written to logs', detail: 'Redact secrets before logging.' },
  { rule: 'unsafe-html', severity: 'medium', pattern: /dangerouslySetInnerHTML|\.innerHTML\s*=/, title: 'Raw HTML injection point', detail: 'Sanitise the input or render it as text to avoid XSS.' },
]

const ENV_FILE = /(^|\/)\.env(\.[\w-]+)*$/
const ENV_TEMPLATE = /\.(example|sample|template|dist|defaults|schema|test)$/
const SECRET_NAME = /SECRET|PASSWORD|PASSWD|TOKEN|PRIVATE_KEY|API_?KEY|ACCESS_KEY|CREDENTIAL/i
const PLACEHOLDER = /change[_-]?me|placeholder|example|dummy|your[_-]|xxx|^<|\$\{/i
// Settings that merely mention a credential: lifetimes, locations, switches.
const SETTING_NAME = /_(TTL|EXPIR\w*|LIFETIME|LENGTH|TIMEOUT|URL|URI|ENDPOINT|PATH|FILE|DIR|NAME|ID|ENABLED|ALGORITHM|HEADER|PREFIX)$/i
const SETTING_VALUE = /^(\d+(\.\d+)?(ms|s|m|h|d|w|y)?|true|false|yes|no|on|off|null|none|\w+:\/\/(?![^/\s]*:[^@\s]*@)\S*|(\.{1,2}|\/(etc|var|run|home|opt|usr|srv|tmp|mnt|secrets?))\/\S*)$/i
// A URL carrying a password for a host other than the developer's own machine.
const URL_WITH_PASSWORD = /:\/\/[^:/\s]+:[^@\s]+@(?!localhost|127\.0\.0\.1|db[:/]|postgres[:/])/

/** A real `.env` file in the diff puts its secrets into git history. Values are never echoed back. */
function detectCommittedSecrets({ file, added }, add) {
  if (!ENV_FILE.test(file.path) || ENV_TEMPLATE.test(file.path)) return
  const leaked = added.flatMap((line) => {
    const [, name, raw] = line.text.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*)$/) ?? []
    const value = raw?.trim().replace(/^(['"])(.*)\1$/, '$2')
    const named = SECRET_NAME.test(name) && !SETTING_NAME.test(name) && !SETTING_VALUE.test(value ?? '')
    const secret = value && value.length >= 6 && !PLACEHOLDER.test(value) && (named || URL_WITH_PASSWORD.test(value))
    return secret ? [{ name, line: line.no }] : []
  })
  if (!leaked.length) return
  add({
    rule: 'secret-file-committed', severity: 'critical', category: 'security',
    title: `Secrets committed in ${code(basename(file.path))}`,
    detail: `${list(leaked.map((l) => l.name))} would stay in git history. Rotate ${leaked.length === 1 ? 'it' : 'them'}, remove the file and add it to ${code('.gitignore')}.`,
    file: file.path, line: leaked[0].line, before: null, after: leaked.map((l) => `${l.name}=••••••`).join('\n'), subject: { type: 'file', file: file.path },
  })
}

function detectSecurityPatterns({ file, added, removed, isTest }, add) {
  if (isTest || !['js', 'python', 'config', 'json', 'sql'].includes(file.language)) return
  const seen = new Set()
  for (const line of added) {
    for (const rule of PATTERNS) {
      if (seen.has(rule.rule) || !rule.pattern.test(line.text) || rule.exclude?.test(line.text)) continue
      seen.add(rule.rule)
      // Do not repeat a credential in the report.
      const shown = rule.rule === 'hardcoded-secret' ? line.text.trim().replace(/([:=]\s*)(['"])[^'"\s]{8,}\2/g, '$1$2••••••$2') : line.text.trim()
      add({ rule: rule.rule, severity: rule.severity, category: 'security', title: rule.title, detail: rule.detail, file: file.path, line: line.no, before: null, after: shown, subject: { type: 'file', file: file.path } })
    }
  }
  if (removed.some((l) => /jwt\s*\.\s*verify\s*\(/.test(l.text)) && added.some((l) => /jwt\s*\.\s*decode\s*\(/.test(l.text)) && !added.some((l) => /jwt\s*\.\s*verify\s*\(/.test(l.text))) {
    const line = added.find((l) => /jwt\s*\.\s*decode/.test(l.text))
    add({ rule: 'jwt-verification-removed', severity: 'critical', category: 'security', title: 'JWT signature verification replaced by decode', detail: 'jwt.decode does not check the signature; anyone can forge a token.', file: file.path, line: line.no, before: removed.find((l) => /jwt\s*\.\s*verify/.test(l.text)).text.trim(), after: line.text.trim(), subject: { type: 'file', file: file.path } })
  }
}

/** Other files in the same diff that still use what the diff removes. */
function detectStaleReferences(analyses, findings, add) {
  const symbolFindings = findings.filter((f) => f.subject.type === 'symbol' && ['export-removed', 'export-renamed', 'signature-required-param'].includes(f.rule))
  for (const analysis of analyses) {
    if (analysis.file.status === 'deleted') continue
    for (const finding of symbolFindings) {
      if (finding.file === analysis.file.path) continue
      const imported = analysis.next.imports.find((i) => importResolvesTo(i.source, analysis.file.path, finding.file) && i.names.some((n) => n.name === finding.meta.name))
      if (!imported) continue
      if (finding.rule !== 'signature-required-param') {
        add({ rule: 'stale-import', severity: 'critical', category: 'api', breaking: true, title: `${code(basename(analysis.file.path))} still imports ${code(finding.meta.name)}`, detail: 'The same diff removes that export, so the build fails.', file: analysis.file.path, line: imported.line, after: imported.text, subject: { type: 'file', file: analysis.file.path } })
        continue
      }
      const alias = imported.names.find((n) => n.name === finding.meta.name).alias
      const bad = findCallSites(analysis.added, alias).find((call) => call.args.length < finding.meta.required)
      if (bad) add({ rule: 'stale-call', severity: 'critical', category: 'api', breaking: true, title: `${code(basename(analysis.file.path))} calls ${code(alias)} with too few arguments`, detail: `It passes ${bad.args.length} of ${finding.meta.required} required arguments.`, file: analysis.file.path, line: bad.line, after: bad.text, subject: { type: 'file', file: analysis.file.path } })
    }
  }
}

function detectHygiene(analyses, findings, add) {
  // Only worth raising when there is something a test could have caught.
  if (!findings.some((f) => f.severity !== 'info')) return
  const source = analyses.filter((a) => ['js', 'python', 'sql', 'prisma'].includes(a.file.language) && !a.isTest && !a.isGenerated && a.file.additions + a.file.deletions > 0)
  if (source.length && !analyses.some((a) => a.isTest) && analyses[0].file.status !== 'snippet') {
    add({ rule: 'no-tests', severity: 'info', category: 'hygiene', title: 'No tests changed', detail: `${source.length} source file(s) changed without a matching test update.`, file: source[0].file.path, line: 1, subject: { type: 'file', file: source[0].file.path } })
  }
}

export function detectFindings(analyses, sources) {
  const findings = []
  // `side` says which version of the file `line` counts in, so a viewer can point at the right row.
  const add = (finding) => findings.push({ breaking: false, meta: {}, side: 'new', ...finding })
  for (const analysis of analyses) {
    if (analysis.isTest || analysis.isGenerated) continue
    detectSymbols(analysis, add)
    detectRoutes(analysis, add)
    detectAuthTransport(analysis, add, { analyses, sources })
    detectExpiry(analysis, add)
    detectDependencies(analysis, add)
    detectCommittedSecrets(analysis, add)
    detectSecurityPatterns(analysis, add)
  }
  detectEnvironment(analyses, sources, add)
  const operations = detectSchema(analyses, add, { sources })
  detectUnitChanges(analyses, operations, add)
  detectStaleReferences(analyses, findings, add)
  detectHygiene(analyses, findings, add)
  return { findings, operations }
}
