import { splitBundle } from './diff.js'
import { AUTH_MIDDLEWARE, configKeys } from './detect.js'
import { CLIENT_RECEIVER, extractSegment, findCallSites, referencesColumn } from './extract.js'
import {
  basename, columnKey, findClosing, importResolvesTo, lineAt, lineStarts, maskComments,
  normalizeRoutePath, objectEntries, skipString, splitTopLevel, tableKey,
} from './lex.js'
import { SEVERITY_RANK, maxSeverity } from './severity.js'

// ---------------------------------------------------------------------------
// Client-side HTTP calls
// ---------------------------------------------------------------------------

export function clientPath(url) {
  const path = url.replace(/^https?:\/\/[^/]+/, '').replace(/^\$?\{[^}]*\}(?=\/)/, '')
  if (!path.startsWith('/') || path.startsWith('//')) return null
  return path.replace(/\?.*$/, '')
}

function enclosingBlockEnd(code, offset) {
  let depth = 0
  for (let i = offset; i < code.length; i++) {
    const c = code[i]
    if (c === '"' || c === "'" || c === '`') {
      // Template literals are scanned too: `${data.id}` is still a read.
      i = skipString(code, i) - 1
      continue
    }
    if (c === '{') depth++
    else if (c === '}' && depth-- === 0) return i
  }
  return code.length
}

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Property names the caller reads from this call's response payload. */
function responseReads(code, start, end, isFetch) {
  const reads = new Set()
  const payloads = new Set()
  const responses = new Set()
  const addPattern = (pattern) => {
    for (const part of splitTopLevel(pattern.replace(/^\{|\}$/g, ''))) {
      const name = part.match(/^[\w$]+/)?.[0]
      if (name) reads.add(name)
    }
  }
  const prefix = code.slice(code.lastIndexOf('\n', start) + 1, start)
  let m
  if ((m = prefix.match(/(?:const|let|var)\s*\{\s*data\s*(?::\s*(\{[^}]*\}|[\w$]+))?\s*(?:,[^}]*)?\}\s*=\s*(?:await\s+)?$/))) {
    if (!m[1]) payloads.add('data')
    else if (m[1].startsWith('{')) addPattern(m[1])
    else payloads.add(m[1])
  } else if ((m = prefix.match(/(?:const|let|var)\s*(\{[^}]*\})\s*=\s*(?:await\s+)?$/))) addPattern(m[1])
  else if ((m = prefix.match(/(?:const|let|var)\s+([\w$]+)\s*=\s*(?:await\s+)?$/))) responses.add(m[1])

  const rest = code.slice(end, enclosingBlockEnd(code, end))
  if ((m = rest.match(/^\s*\.then\(\s*(?:async\s*)?\(?\s*([\w$]+)\s*\)?\s*=>/))) responses.add(m[1])
  if (/^\s*\.then\(\s*(?:async\s*)?\(\s*\{\s*data\s*\}\s*\)\s*=>/.test(rest)) payloads.add('data')
  if ((m = rest.match(/\.json\(\)\s*\)\s*\.then\(\s*(?:async\s*)?\(?\s*([\w$]+)/))) payloads.add(m[1])

  for (const response of responses) {
    for (const json of rest.matchAll(new RegExp(`(?:const|let|var)\\s*(\\{[^}]*\\}|[\\w$]+)\\s*=\\s*await\\s+${escapeRegex(response)}\\s*\\.\\s*json\\(\\)`, 'g'))) {
      if (json[1].startsWith('{')) addPattern(json[1])
      else payloads.add(json[1])
    }
    if (!isFetch) {
      payloads.add(`${response}.data`)
      if (new RegExp(`\\{\\s*data\\s*\\}\\s*=\\s*${escapeRegex(response)}(?![\\w$.])`).test(rest)) payloads.add('data')
    }
  }
  const expressionOf = (payload) => payload.split('.').map(escapeRegex).join('\\s*\\??\\.\\s*')
  const addReads = (source, payload) => {
    const expression = expressionOf(payload)
    for (const read of source.matchAll(new RegExp(`(?<![\\w$.])${expression}\\s*(?:\\?\\.|\\.)\\s*([\\w$]+)(?![\\w$])(?!\\s*\\()`, 'g'))) reads.add(read[1])
    for (const destructured of source.matchAll(new RegExp(`(?:const|let|var)\\s*(\\{[^}]*\\})\\s*=\\s*${expression}(?![\\w$.])`, 'g'))) addPattern(destructured[1])
  }
  for (const payload of payloads) addReads(rest, payload)
  for (const variable of stateVariables(code, start, rest, payloads, responses)) addReads(code, variable)
  return reads
}

/**
 * React: a payload stored in state or returned by useQuery is read through that variable,
 * anywhere in the component rather than only in the block that fetched it.
 */
function stateVariables(code, start, rest, payloads, responses) {
  const variables = new Set()
  const setters = new Map([...code.matchAll(/\[\s*([\w$]+)\s*,\s*([\w$]+)\s*\]\s*=\s*(?:React\s*\.\s*)?useState\b/g)].map((m) => [m[2], m[1]]))
  const store = (setter) => setters.has(setter) && variables.add(setters.get(setter))
  if (setters.size) {
    store(rest.match(/^[^;]*?\.json\(\)\s*\)\s*\.then\(\s*([\w$]+)\s*\)/)?.[1])
    const stored = [
      ...[...payloads].map((p) => p.split('.').map(escapeRegex).join('\\s*\\??\\.\\s*')),
      ...[...responses].map((r) => `await\\s+${escapeRegex(r)}\\s*\\.\\s*json\\(\\)`),
    ]
    for (const value of stored) for (const m of rest.matchAll(new RegExp(`(?<![\\w$.])([\\w$]+)\\(\\s*${value}\\s*\\)`, 'g'))) store(m[1])
  }
  const query = code.slice(0, start).match(/(?:const|let)\s*\{\s*data(?:\s*:\s*([\w$]+))?[^}]*\}\s*=\s*useQuery\b(?![\s\S]*\b(?:const|let)\s*\{)[\s\S]*$/)
  if (query) variables.add(query[1] ?? 'data')
  return variables
}

function bodyKeys(method, fnName, args) {
  let literal = null
  if (!fnName && /^(POST|PUT|PATCH)$/.test(method)) {
    if (!args.length) return []
    literal = args[0].startsWith('{') ? args[0] : null
  } else {
    const options = args.find((a) => a.startsWith('{'))
    if (!options) return null
    const inline = options.match(/(?:JSON\.stringify\(\s*|\b(?:body|data|json)\s*:\s*)\{/)
    if (!inline) return null
    const open = inline.index + inline[0].length - 1
    const close = findClosing(options, open)
    literal = close === -1 ? null : options.slice(open, close + 1)
  }
  if (!literal) return null
  const entries = objectEntries(literal.slice(1, literal.lastIndexOf('}')))
  return entries.some((e) => e.spread !== undefined) ? null : entries.map((e) => e.key)
}

export function extractApiCalls(content, language) {
  if (language !== 'js' && language !== 'python') return []
  const code = maskComments(content, language)
  const starts = lineStarts(code)
  const lines = content.split('\n')
  const calls = []
  const pattern = /(?<![\w$.])(?:this\.)?(?:([A-Za-z_$][\w$]*)\s*\.\s*(get|post|put|patch|delete)|(fetch|\$fetch|useSWR|ky|axios))\s*(?:<[^()\n]*>)?\s*\(\s*(?:f(?=['"]))?(['"`])((?:[^'"`\n\\$]|\\.|\$(?!\{)|\$\{[^}\n]*\})*)\4/g
  for (const m of code.matchAll(pattern)) {
    const [whole, receiver, verb, fnName, , url] = m
    const path = clientPath(url)
    if (!path) continue
    const open = m.index + whole.indexOf('(')
    const close = findClosing(code, open)
    const afterUrl = m.index + whole.length
    const args = splitTopLevel(code.slice(afterUrl, close === -1 ? afterUrl + 600 : close))
    if (receiver && args.some((a) => /^(async\b|function\b|\(|[\w$]+\s*=>)/.test(a))) continue // a server route definition
    if (receiver && !CLIENT_RECEIVER.test(receiver) && !path.startsWith('/api')) continue
    const options = fnName ? args.find((a) => a.startsWith('{')) : null
    const method = verb?.toUpperCase() ?? options?.match(/method\s*:\s*['"`](\w+)['"`]/i)?.[1].toUpperCase() ?? (options && /method\s*[:,}]/.test(options) ? 'ANY' : 'GET')
    const line = lineAt(starts, m.index)
    calls.push({
      method,
      path,
      norm: normalizeRoutePath(path),
      line: line + 1,
      text: lines[line].trim(),
      bodyKeys: method === 'GET' ? null : bodyKeys(method, fnName, args),
      reads: responseReads(code, m.index, close === -1 ? afterUrl : close + 1, fnName === 'fetch'),
      hasAuthHeader: /authorization/i.test(args.join(' ')),
    })
  }
  return calls
}

export function parseContext(text) {
  return splitBundle(text ?? '', 'context.ts').map((file) => {
    const lines = file.content.split('\n').map((t, i) => ({ text: t, no: i + 1, changed: false }))
    return {
      ...file,
      lines,
      symbols: extractSegment({ header: '', start: 1, lines }, file.path, file.language),
      calls: extractApiCalls(file.content, file.language),
    }
  })
}

// ---------------------------------------------------------------------------
// Route index and matching
// ---------------------------------------------------------------------------

export function routeIndex(analyses) {
  const index = new Map()
  for (const analysis of analyses) {
    const path = analysis.file.path
    for (const route of analysis.old.routes) index.set(route.key, { ...route, file: path, removed: true, touched: false })
    for (const route of analysis.next.routes) index.set(route.key, { ...route, file: path, removed: false, touched: false })
    for (const side of [analysis.old, analysis.next]) {
      for (const item of [...side.routes, ...side.responses, ...side.requests, ...side.db]) {
        const key = item.key ?? item.route
        if (item.changed && index.has(key)) index.get(key).touched = true
      }
    }
  }
  return index
}

function matchScore(call, route) {
  if (route.method !== 'ALL' && call.method !== 'ANY' && route.method !== call.method) return 0
  let client = call.norm.split('/').filter(Boolean)
  let server = normalizeRoutePath(route.path).split('/').filter(Boolean)
  // Clients configured with a baseURL often omit "/api" or "/api/v1".
  if (server.length > client.length && server[0] === 'api' && server.slice(1, server.length - client.length).every((s) => /^v\d+$/.test(s))) {
    server = server.slice(server.length - client.length)
  }
  // A router mounted with `app.use('/api', router)` declares its paths without that prefix.
  let mounted = false
  if (client.length > server.length && /^(router|routes?)$|(Router|Routes)$/.test(route.receiver ?? '')) {
    const prefix = client.slice(0, client.length - server.length)
    if (prefix.every((s) => s === 'api' || /^v\d+$/.test(s))) {
      client = client.slice(prefix.length)
      mounted = true
    }
  }
  if (client.length !== server.length) return 0
  // An exact declaration wins over one that needs the assumed prefix.
  let score = mounted ? 0.5 : 1
  for (let i = 0; i < client.length; i++) {
    if (client[i] === server[i]) score += 2
    else if (server[i] === ':param') score += 1
    else return 0
  }
  return score
}

export function matchRoute(call, routes) {
  let best = null
  let bestScore = 0
  for (const route of routes.values()) {
    const score = matchScore(call, route)
    // Prefer the route that still exists when both old and new match equally.
    if (score > bestScore || (score === bestScore && score && best?.removed && !route.removed)) {
      best = route
      bestScore = score
    }
  }
  return best
}

export const isGuarded = (route) => route.middleware.some((m) => AUTH_MIDDLEWARE.test(m))

export function consumerKind(path, language) {
  if (language === 'config') return 'config'
  if (/\.(tsx|jsx|vue|svelte)$/.test(path) || /(^|\/)(components|screens|pages|views)\//.test(path)) return 'component'
  if (/(^|\/)(apps\/(web|mobile|client|frontend)|frontend|client)\//.test(path)) return 'client'
  return 'service'
}

export function serviceOf(path, language) {
  const match = path.match(/^(apps|services|packages|libs|modules)\/([^/]+)/)
  if (match) return `${match[1]}/${match[2]}`
  if (language === 'config') return 'deploy config'
  return path.includes('/') ? path.split('/')[0] : '(root)'
}

// ---------------------------------------------------------------------------
// Impact resolution
// ---------------------------------------------------------------------------

const code_ = (value) => `\`${value}\``

const SIGNATURE_RULES = ['signature-required-param', 'signature-reordered', 'signature-param-removed']

const breaksCall = (finding, call) =>
  finding.rule === 'signature-required-param' ? call.args.length < finding.meta.required
    : finding.rule === 'signature-reordered' ? call.args.length > 1
      : call.args.length > finding.meta.newParams.length

/** Names that refer to an instance of `owner` here: imports, typed variables and `new` results. */
function instancesOf(content, owner, imported) {
  const names = new Set(imported)
  for (const m of content.matchAll(new RegExp(`([\\w$]+)\\s*\\??\\s*(?::\\s*${owner}(?![\\w$])|=\\s*(?:new\\s+)?${owner}\\s*\\()`, 'g'))) names.add(m[1])
  return names
}

function methodReason(consumer, finding, calls, via, add) {
  const label = `${finding.meta.owner}.${finding.subject.name}`
  const shown = (call) => code_(`.${finding.subject.name}(${call.args.join(', ')})`)
  if (finding.rule === 'method-removed') {
    const what = finding.meta.replacement ? `was renamed to ${code_(finding.meta.replacement)}` : 'no longer exists'
    add(finding, { broken: true, severity: 'critical', line: calls[0].line, text: `Calls ${shown(calls[0])}, but ${code_(label)} ${what}.`, via })
    return
  }
  if (SIGNATURE_RULES.includes(finding.rule)) {
    const bad = calls.find((call) => breaksCall(finding, call))
    add(finding, bad
      ? { broken: true, severity: 'critical', line: bad.line, text: `Calls ${shown(bad)} with ${bad.args.length} argument${bad.args.length === 1 ? '' : 's'}. ${finding.title}.`, via }
      : { broken: false, severity: 'medium', line: calls[0].line, text: `Calls ${code_(label)}, whose signature changed. Verify every call.`, via })
    return
  }
  const unawaited = finding.rule === 'sync-to-async' && calls.find((call) => !call.awaited)
  add(finding, unawaited
    ? { broken: true, severity: 'high', line: unawaited.line, text: `Calls ${shown(unawaited)} without ${code_('await')}; it now returns a Promise.`, via }
    : { broken: false, severity: 'low', line: calls[0].line, text: `Calls ${code_(label)}: ${finding.title}.`, via })
}

/** The first `<Name prop=…>` among `props`. Attribute values may hold one level of nested braces. */
function findPassedProp(content, name, props) {
  const attributes = '(?:[^<>{}]|\\{(?:[^{}]|\\{[^{}]*\\})*\\})*?'
  const found = content.match(new RegExp(`<${escapeRegex(name)}(?![\\w$.])${attributes}\\s(${props.map(escapeRegex).join('|')})(?=[\\s=/>])`))
  return found && { prop: found[1], line: content.slice(0, found.index + found[0].length).split('\n').length }
}

/** Code that still writes or compares an enum value the schema no longer has. */
function enumReasons(consumer, findings, add) {
  for (const f of findings.filter((x) => x.rule === 'schema-drop-enum-value')) {
    const { enumName, value, fields } = f.meta
    const pattern = new RegExp(`(?<![\\w$.])${enumName}\\.${value}(?![\\w$])|(?<![\\w$])(?:${fields.map(escapeRegex).join('|')})['"]?\\s*(?::|===?|!==?|=)\\s*['"]${value}['"]`)
    const line = consumer.lines.find((l) => pattern.test(l.text))
    if (line) add(f, { broken: true, severity: 'high', line: line.no, via: { type: 'file', key: f.file }, text: `Uses ${code_(value)}, which ${code_(enumName)} no longer allows.` })
  }
}

function importReasons(consumer, analyses, findings, add) {
  for (const imp of consumer.symbols.imports) {
    for (const finding of findings) {
      if (finding.rule === 'dependency-removed' && (imp.source === finding.meta.name || imp.source.startsWith(`${finding.meta.name}/`))) {
        add(finding, { broken: true, severity: 'high', line: imp.line, text: `Imports ${code_(imp.source)}, which is removed from the manifest.`, via: { type: 'package', key: finding.meta.name } })
      }
    }
    for (const { file } of analyses) {
      const viaOldPath = file.status === 'renamed' && importResolvesTo(imp.source, consumer.path, file.oldPath)
      if (viaOldPath) {
        add(findings.find((f) => f.rule === 'file-moved' && f.file === file.path), { broken: true, severity: 'critical', line: imp.line, text: `Imports the old path ${code_(imp.source)}; the file moved to ${code_(file.path)}.`, via: { type: 'file', key: file.path } })
        continue
      }
      if (!importResolvesTo(imp.source, consumer.path, file.path)) continue
      const symbolFindings = findings.filter((f) => f.subject.type === 'symbol' && f.subject.file === file.path)
      const names = imp.names.map((n) => ({ name: n.name, alias: n.alias }))
      if (imp.defaultName) names.push({ name: 'default', alias: imp.defaultName })
      if (imp.namespace) {
        for (const f of symbolFindings) if (consumer.content.includes(`${imp.namespace}.${f.subject.name}`)) names.push({ name: f.subject.name, alias: f.subject.name })
      }
      let reported = false
      for (const finding of symbolFindings.filter((f) => f.meta.member)) {
        const receivers = instancesOf(consumer.content, finding.meta.owner, names.map((n) => n.alias))
        const calls = findCallSites(consumer.lines, finding.subject.name, { receivers })
        if (!calls.length) continue
        reported = true
        methodReason(consumer, finding, calls, { type: 'file', key: file.path }, add)
      }
      for (const { name, alias } of names) {
        for (const finding of symbolFindings.filter((f) => f.subject.name === name && !f.meta.member)) {
          reported = true
          const via = { type: 'file', key: file.path }
          const line = imp.line
          if (finding.rule === 'export-removed' || finding.rule === 'export-renamed') {
            const what = finding.meta.replacement ? `was renamed to ${code_(finding.meta.replacement)}` : 'no longer exists'
            add(finding, { broken: true, severity: 'critical', line, text: `Imports ${code_(name)}, which ${what}. The build fails.`, via })
          } else if (SIGNATURE_RULES.includes(finding.rule)) {
            const bad = findCallSites(consumer.lines, alias).find((call) => breaksCall(finding, call))
            if (bad) add(finding, { broken: true, severity: 'critical', line: bad.line, text: `Calls ${code_(`${alias}(${bad.args.join(', ')})`)} with ${bad.args.length} argument${bad.args.length === 1 ? '' : 's'}. ${finding.title}.`, via })
            else add(finding, { broken: false, severity: 'medium', line, text: `Imports ${code_(name)}, whose signature changed. Verify every call.`, via })
          } else if (finding.rule === 'component-props-removed') {
            const use = findPassedProp(consumer.content, alias, finding.meta.props)
            add(finding, use
              ? { broken: true, severity: 'high', line: use.line, text: `Passes ${code_(use.prop)} to ${code_(`<${alias}>`)}, which no longer reads it.`, via }
              : { broken: false, severity: 'low', line, text: `Renders ${code_(`<${alias}>`)}, whose props changed.`, via })
          } else if (finding.rule === 'sync-to-async') {
            const bad = findCallSites(consumer.lines, alias).find((call) => !call.awaited)
            add(finding, bad
              ? { broken: true, severity: 'high', line: bad.line, text: `Calls ${code_(`${alias}()`)} without ${code_('await')}; it now returns a Promise.`, via }
              : { broken: false, severity: 'low', line, text: `Imports ${code_(name)}, which became async.`, via })
          } else {
            add(finding, { broken: false, severity: 'medium', line, text: `Uses ${code_(name)}: ${finding.title}.`, via })
          }
        }
      }
      if (reported || file.status === 'added') continue
      if (file.status === 'deleted') add(null, { broken: true, severity: 'high', line: imp.line, text: `Imports from deleted file ${code_(file.path)}.`, via: { type: 'file', key: file.path } })
      else add(null, { broken: false, severity: 'low', line: imp.line, text: `Imports ${names.map((n) => code_(n.alias)).join(', ') || 'side effects'} from the modified ${code_(basename(file.path))}.`, via: { type: 'file', key: file.path } })
    }
  }
}

function apiReasons(consumer, routes, findings, sendsBearer, add) {
  for (const call of consumer.calls) {
    const route = matchRoute(call, routes)
    if (!route) continue
    const via = { type: 'route', key: route.key }
    const at = { line: call.line, via }
    const related = findings.filter((f) => f.subject.type === 'route' && f.subject.key === route.key)
    let reported = false
    for (const f of related) {
      const { field, replacement } = f.meta
      let reason = null
      if (f.rule === 'route-removed') {
        reason = { broken: true, severity: 'critical', text: `Calls ${code_(route.key)}, which this change removes${f.meta.replacement ? ` (replaced by ${code_(f.meta.replacement)})` : ''}. Requests 404.` }
      } else if (f.rule === 'response-field-removed') {
        reason = call.reads.has(field)
          ? { broken: true, severity: 'critical', text: `Reads ${code_(field)} from ${code_(route.key)}, which no longer returns it${replacement ? ` (now ${code_(replacement)})` : ''}. Value is ${code_('undefined')}.` }
          : { broken: false, severity: 'low', text: `Calls ${code_(route.key)}, whose response lost ${code_(field)}.` }
      } else if (f.rule === 'request-field-renamed' && call.bodyKeys?.includes(field) && !call.bodyKeys.includes(replacement)) {
        reason = { broken: true, severity: 'critical', text: `Sends ${code_(field)}; ${code_(route.key)} now expects ${code_(replacement)}. The request is rejected.` }
      } else if (f.rule === 'request-field-required' && call.bodyKeys && !call.bodyKeys.includes(field)) {
        reason = { broken: true, severity: 'critical', text: `Never sends the newly required ${code_(field)}, so every request is rejected.` }
      } else if (f.rule === 'auth-added' && !call.hasAuthHeader && !sendsBearer) {
        reason = { broken: true, severity: 'high', text: `Calls ${code_(route.key)} without credentials; it now requires authentication.` }
      } else if (f.rule === 'auth-removed') {
        reason = { broken: false, severity: 'medium', text: `Calls ${code_(route.key)}, which no longer checks authentication.` }
      } else if (f.rule === 'ownership-scope-removed') {
        reason = { broken: false, severity: 'medium', text: `Calls ${code_(route.key)}, which now returns other users’ records.` }
      } else if (f.rule === 'response-units-changed') {
        const column = f.meta.column
        const reads = call.reads.has(column) || new RegExp(`\\.\\s*${escapeRegex(column)}(?![\\w$])`).test(consumer.content)
        const { operator, factor } = f.meta.rescale
        reason = reads
          ? { broken: true, severity: 'critical', text: `Displays ${code_(column)} from ${code_(route.key)}; values are now ${operator}${factor}, so amounts are off by ${factor}×.` }
          : { broken: false, severity: 'low', text: `Calls ${code_(route.key)}, whose ${code_(column)} units changed.` }
      } else if (f.severity !== 'info') {
        const about = `${code_(route.key)} `
        reason = { broken: false, severity: 'low', text: f.title.startsWith(about) ? `Calls ${about.trim()}, which ${f.title.slice(about.length)}.` : `Calls ${about.trim()}: ${f.title}.` }
      }
      if (!reason) continue
      reported = true
      add(f, { ...reason, ...at })
    }
    if (!reported && route.touched) add(null, { broken: false, severity: 'low', text: `Calls ${code_(route.key)}, whose handler changed.`, ...at })
  }
}

function transportReasons(consumer, routes, findings, sendsBearer, add) {
  const finding = findings.find((f) => f.rule === 'auth-transport-changed' && f.meta.from === 'header')
  if (!finding || !sendsBearer) return
  const global = /interceptors\s*\.\s*request|defaults\s*\.\s*headers|axios\s*\.\s*create/.test(consumer.content)
  const guardedCall = consumer.calls.some((call) => {
    const route = matchRoute(call, routes)
    return route && !route.removed && isGuarded(route)
  })
  const line = consumer.lines.find((l) => /Bearer/.test(l.text))?.no ?? 1
  const broken = global || guardedCall
  const guard = finding.meta.guard ?? 'the auth middleware'
  add(finding, {
    broken, severity: broken ? 'critical' : 'low', line, via: { type: 'auth', key: finding.file },
    text: broken
      ? `Sends ${code_('Authorization: Bearer')}, but ${code_(guard)} now only reads the ${code_(finding.meta.cookie)} cookie, so authenticated requests get 401.`
      : `Sends a Bearer token that ${code_(guard)} no longer reads.`,
  })
}

function environmentReasons(consumer, findings, envNames, add) {
  if (consumer.language === 'config') {
    const keys = configKeys(consumer.content)
    const envFile = /(^|\/)\.env|\.env(\.|$)|compose/i.test(consumer.path) || [...keys].some((k) => envNames.has(k))
    if (!envFile) return
    for (const f of findings) {
      if (!['env-renamed', 'env-added'].includes(f.rule) || !f.meta.required || keys.has(f.meta.name)) continue
      const oldLine = f.meta.from ? consumer.lines.find((l) => l.text.startsWith(`${f.meta.from}=`) || l.text.includes(`${f.meta.from}:`)) : null
      add(f, {
        broken: true, severity: 'critical', line: oldLine?.no ?? 1, via: { type: 'env', key: f.meta.name },
        text: `Does not define ${code_(f.meta.name)}${oldLine ? ` (still has ${code_(f.meta.from)})` : ''}. Deploys from this config start without it.`,
      })
    }
    return
  }
  for (const f of findings) {
    if (f.rule !== 'env-renamed' && f.rule !== 'env-removed') continue
    const use = consumer.symbols.env.find((e) => e.name === f.meta.from)
    if (!use) continue
    add(f, f.rule === 'env-renamed'
      ? { broken: true, severity: 'high', line: use.line, via: { type: 'env', key: f.meta.name }, text: `Reads ${code_(`process.env.${f.meta.from}`)}, which this change replaces with ${code_(f.meta.name)}.` }
      : { broken: false, severity: 'low', line: use.line, via: { type: 'env', key: f.meta.name }, text: `Still reads ${code_(f.meta.from)}, which the changed code no longer uses.` })
  }
}

const sameTable = (a, b) => tableKey(a) === tableKey(b)

function databaseReasons(consumer, findings, add) {
  const dataFindings = findings.filter((f) => f.meta.op?.table)
  for (const access of consumer.symbols.db) {
    for (const f of dataFindings) {
      const op = f.meta.op
      if (!sameTable(op.table, access.table)) continue
      const references = op.column && (referencesColumn(access, op.table, op.column, sameTable) || (op.field && referencesColumn(access, op.table, op.field, sameTable)))
      const target = `${op.table}.${op.column}`
      const inserts = /^(create|createMany|createManyAndReturn|upsert|insert)$/.test(access.op)
      const provides = access.via === 'sql'
        ? access.identifiers.some((i) => columnKey(i.name) === columnKey(op.column ?? ''))
        : [...access.dataKeys].some((k) => [op.column, op.field].filter(Boolean).some((c) => columnKey(k) === columnKey(c)))
      let reason = null
      if (op.kind === 'drop-table' || op.kind === 'rename-table' || op.kind === 'truncate') {
        const what = op.kind === 'drop-table' ? 'dropped' : op.kind === 'rename-table' ? `renamed to ${code_(op.newName)}` : 'truncated'
        reason = { broken: true, severity: 'critical', text: `Queries ${code_(access.table)}, which is ${what}.` }
      } else if ((op.kind === 'drop-column' || op.kind === 'rename-column') && references) {
        const what = op.kind === 'drop-column' ? 'is dropped' : `was renamed to ${code_(op.newName)}`
        reason = { broken: true, severity: 'critical', text: `References ${code_(target)}, which ${what}. The query errors.` }
      } else if ((op.kind === 'add-required' || op.kind === 'set-not-null') && inserts) {
        if (!provides && (access.via === 'sql' || access.dataKnown)) reason = { broken: true, severity: 'critical', text: `Inserts into ${code_(op.table)} without ${code_(op.column)}. NOT NULL rejects the row.` }
      } else if (op.kind === 'type-change' && references) {
        reason = op.rescale
          ? { broken: true, severity: 'critical', text: `${access.kind === 'write' ? 'Writes' : 'Reads'} ${code_(target)} in the old unit; stored values are now ${op.rescale.operator}${op.rescale.factor}.` }
          : { broken: false, severity: 'medium', text: `Uses ${code_(target)}, whose type changes to ${code_(op.type)}.` }
      }
      if (!reason) continue
      add(f, { ...reason, line: access.line, via: { type: 'table', key: tableKey(op.table) } })
    }
  }
}

export function resolveImpact({ context, findings, analyses, routes }) {
  const changed = new Set(analyses.flatMap((a) => [a.file.path, a.file.oldPath]))
  const envNames = new Set(analyses.flatMap((a) => [...a.old.env, ...a.next.env].map((e) => e.name)))
  const consumers = []
  for (const consumer of context) {
    if (changed.has(consumer.path)) continue
    const reasons = []
    const seen = new Set()
    const add = (finding, reason) => {
      const key = `${finding?.id ?? 'ref'}|${reason.line}|${reason.via.key}`
      if (seen.has(key)) return
      seen.add(key)
      reasons.push({ findingId: finding?.id ?? null, ...reason })
    }
    const sendsBearer = /Authorization['"]?\s*[:=]\s*[`'"]\s*Bearer|Bearer\s+\$\{/.test(consumer.content)

    importReasons(consumer, analyses, findings, add)
    enumReasons(consumer, findings, add)
    apiReasons(consumer, routes, findings, sendsBearer, add)
    transportReasons(consumer, routes, findings, sendsBearer, add)
    environmentReasons(consumer, findings, envNames, add)
    databaseReasons(consumer, findings, add)
    for (const f of findings) {
      if (f.rule === 'cookie-parser-missing' && f.file === consumer.path) {
        const needs = findings.find((x) => x.rule === 'auth-transport-changed')?.file ?? f.file
        add(f, { broken: true, severity: 'critical', line: f.line, via: { type: 'auth', key: needs }, text: `Creates the Express app without ${code_('cookieParser()')}; ${code_('req.cookies')} is always undefined.` })
      }
    }

    if (!reasons.length) continue
    reasons.sort((a, b) => Number(b.broken) - Number(a.broken) || SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.line - b.line)
    consumers.push({
      path: consumer.path,
      kind: consumerKind(consumer.path, consumer.language),
      service: serviceOf(consumer.path, consumer.language),
      broken: reasons.some((r) => r.broken),
      severity: maxSeverity(reasons.map((r) => r.severity)),
      reasons,
    })
  }
  return consumers.sort((a, b) => Number(b.broken) - Number(a.broken) || SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.path.localeCompare(b.path))
}

export function groupServices(consumers) {
  const services = new Map()
  for (const consumer of consumers) {
    if (!services.has(consumer.service)) services.set(consumer.service, { name: consumer.service, consumers: [] })
    services.get(consumer.service).consumers.push(consumer)
  }
  return [...services.values()]
    .map((s) => ({ ...s, broken: s.consumers.filter((c) => c.broken).length, severity: maxSeverity(s.consumers.map((c) => c.severity)) }))
    .sort((a, b) => b.broken - a.broken || SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.name.localeCompare(b.name))
}
