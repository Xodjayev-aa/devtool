import {
  columnKey, findClosing, lineAt, lineStarts, maskComments, objectEntries, routeKey, inLineString, skipString, splitTopLevel,
} from './lex.js'

// ---------------------------------------------------------------------------
// Segment preparation
// ---------------------------------------------------------------------------

/**
 * A segment is one side of one hunk. The hunk header (the enclosing function or
 * model line that git prints after `@@`) is prepended so context-dependent
 * matches work even when the declaration sits above the hunk.
 */
function prepare(segment, lang) {
  const header = segment.header ?? ''
  const raw = [header, ...segment.lines.map((line) => line.text)].join('\n')
  let code = maskComments(raw, lang)
  if (lang === 'js') code = code.replace(/^[ \t]*\*(?:\/|[ \t].*)?$/gm, (m) => ' '.repeat(m.length))
  const starts = lineStarts(code)
  const at = (offset) => {
    const index = lineAt(starts, offset)
    if (index === 0) return { no: segment.start, changed: false, header: true, text: header }
    const line = segment.lines[index - 1]
    return { no: line.no, changed: line.changed, header: false, text: line.text }
  }
  const lineEnd = (offset) => {
    const end = code.indexOf('\n', offset)
    return end === -1 ? code.length : end
  }
  const changedBetween = (from, to) => {
    for (let i = lineAt(starts, from); i <= lineAt(starts, to); i++) if (i > 0 && segment.lines[i - 1]?.changed) return true
    return false
  }
  return { code, at, lineEnd, changedBetween }
}

const record = (ctx, offset, extra) => {
  const line = ctx.at(offset)
  return { line: line.no, changed: line.changed, text: line.text.trim(), offset, ...extra }
}

// ---------------------------------------------------------------------------
// Imports, functions, exports, types
// ---------------------------------------------------------------------------

function parseImportClause(clause) {
  const names = []
  const braces = clause.match(/\{([^}]*)\}/)
  if (braces) {
    for (const part of braces[1].split(',')) {
      const spec = part.trim().replace(/^type\s+/, '')
      if (!spec) continue
      const [name, alias] = spec.split(/\s+as\s+|\s*:\s*/)
      names.push({ name: name.trim(), alias: (alias ?? name).trim() })
    }
  }
  const rest = clause.replace(/\{[^}]*\}/, '')
  const namespace = rest.match(/\*\s*as\s+([\w$]+)/)?.[1] ?? null
  const bare = rest.replace(/\*\s*as\s+[\w$]+/, '').replace(/,/g, ' ').trim()
  return { names, namespace, defaultName: /^[\w$]+$/.test(bare) && bare !== 'type' ? bare : null }
}

function extractImports(ctx, out) {
  const { code } = ctx
  const push = (m, source, clause) => out.imports.push(record(ctx, m.index, { source, ...parseImportClause(clause) }))
  for (const m of code.matchAll(/(?<![\w$.])import\s+(?:type\s+(?=[\w$*{]))?([\w$*\s{},]+?)\s+from\s*['"]([^'"\n]+)['"]/g)) push(m, m[2], m[1])
  for (const m of code.matchAll(/(?<![\w$.])import\s*['"]([^'"\n]+)['"]/g)) push(m, m[1], '')
  for (const m of code.matchAll(/(?<![\w$.])(?:(?:const|let|var)\s+(\{[^}]*\}|[\w$]+)\s*=\s*)?(?:await\s+)?(?:require|import)\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g)) push(m, m[2], m[1] ?? '')
  for (const m of code.matchAll(/(?<![\w$.])export\s+(?:type\s+)?(\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*['"]([^'"\n]+)['"]/g)) push(m, m[2], m[1])
  for (const m of code.matchAll(/^\s*from\s+([\w.]+)\s+import\s+([\w, ]+)$/gm)) push(m, m[1].replace(/\./g, '/'), `{${m[2]}}`)
}

const KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'with', 'await', 'typeof', 'new', 'else', 'do',
  'try', 'super', 'case', 'import', 'export', 'yield', 'delete', 'void', 'in', 'of', 'instanceof',
])

function findDefaultEquals(source) {
  let depth = 0
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if ('([{<'.includes(c)) depth++
    else if (')]}'.includes(c) || (c === '>' && source[i - 1] !== '=')) depth--
    else if (c === '=' && depth <= 0 && source[i + 1] !== '>' && source[i + 1] !== '=' && !'<>!='.includes(source[i - 1] || ' ')) return i
  }
  return -1
}

export function parseParams(source) {
  return splitTopLevel(source).map((raw) => {
    let text = raw.replace(/^(?:@[\w.]+(?:\([^)]*\))?\s*)+/, '').replace(/^(?:(?:public|private|protected|readonly|override)\s+)+/, '')
    const rest = text.startsWith('...') || text.startsWith('*')
    text = text.replace(/^(\.\.\.|\*+)/, '')
    let name
    let tail
    if (text[0] === '{' || text[0] === '[') {
      const close = findClosing(text, 0)
      name = text.slice(0, close === -1 ? text.length : close + 1).replace(/\s+/g, ' ')
      tail = close === -1 ? '' : text.slice(close + 1)
    } else {
      name = text.match(/^[\w$]+/)?.[0] ?? text
      tail = text.slice(name.length)
    }
    const optional = /^\s*\?/.test(tail)
    tail = tail.replace(/^\s*\?/, '').trim()
    const eq = findDefaultEquals(tail)
    const typePart = (eq === -1 ? tail : tail.slice(0, eq)).trim()
    return {
      name,
      type: typePart.startsWith(':') ? typePart.slice(1).trim().replace(/\s+/g, ' ') : null,
      optional,
      hasDefault: eq !== -1,
      rest,
    }
  })
}

export const requiredParams = (params) => params.filter((p) => !p.optional && !p.hasDefault && !p.rest && p.name !== 'this' && p.name !== 'self')

export const formatParams = (params) =>
  params.map((p) => `${p.rest ? '...' : ''}${p.name}${p.optional ? '?' : ''}${p.type ? `: ${p.type}` : ''}${p.hasDefault ? ' = …' : ''}`).join(', ')

/**
 * Classes and exported object literals. A method belongs to the innermost one whose body holds it.
 * Bodies end at the closing brace with the same indentation, because hunks omit lines and break brace counting.
 */
function findOwners(code) {
  const declaration = /^([ \t]*)(export\s+(?:default\s+)?)?(?:abstract\s+)?(?:class\s+([\w$]+)|(?:const|let|var)\s+([\w$]+)\s*(?::[^=\n]+)?=\s*\{[ \t]*$)/gm
  return [...code.matchAll(declaration)].flatMap((m) => {
    const [whole, indent, exported, className, objectName] = m
    if ((objectName && !exported) || inLineString(code, m.index + indent.length)) return []
    const from = m.index + whole.length
    const close = code.slice(from).search(new RegExp(`^${indent}\\}`, 'm'))
    return [{ name: className ?? objectName, named: !!exported && !/default/.test(exported), from, to: close === -1 ? code.length : from + close }]
  })
}

function extractFunctions(ctx, out) {
  const { code } = ctx
  const owners = findOwners(code)
  const add = (name, params, from, to, extra) => {
    if (!inLineString(code, from)) out.functions.push(record(ctx, from, { name, params: parseParams(params), changed: ctx.changedBetween(from, to), ...extra }))
  }
  const fromParen = (open) => {
    const close = findClosing(code, open)
    const end = close === -1 ? ctx.lineEnd(open) : close
    return { close, end, params: code.slice(open + 1, end) }
  }

  for (const m of code.matchAll(/(?<![\w$.])(export\s+)?(default\s+)?(async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*(?:<[^()]*?>)?\s*\(/g)) {
    const { end, params } = fromParen(m.index + m[0].length - 1)
    add(m[4], params, m.index, end, { async: !!m[3], exported: !!m[1], isDefault: !!m[2] })
  }

  const arrow = /(?<![\w$.])(export\s+)?(const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=\n]+?)?=\s*(async\s*)?(?:<[^()]*?>\s*)?(\(|function\b[^(]*\(|([A-Za-z_$][\w$]*)\s*=>)/g
  for (const m of code.matchAll(arrow)) {
    const [whole, exported, , name, isAsync, opener, single] = m
    const meta = { async: !!isAsync, exported: !!exported }
    if (single) {
      add(name, single, m.index, m.index + whole.length, meta)
      continue
    }
    const open = m.index + whole.length - 1
    const { close, end, params } = fromParen(open)
    if (opener === '(' && close !== -1 && !/^\s*(?::\s*(?:\{[^}]*\}|[^;=\n{])*?)?=>/.test(code.slice(close + 1, close + 200))) continue
    add(name, params, m.index, end, meta)
  }

  for (const m of code.matchAll(/^[ \t]+((?:(?:public|private|protected|static|async|override|readonly)\s+)*)\*?([A-Za-z_$][\w$]*)\s*(?:<[^()\n]*?>)?\s*\(/gm)) {
    const name = m[2]
    if (KEYWORDS.has(name)) continue
    const { close, end, params } = fromParen(m.index + m[0].length - 1)
    if (close === -1 || !/^\s*(?::\s*[^{;=\n]+)?\{/.test(code.slice(close + 1, close + 200))) continue
    const at = m.index + m[0].indexOf(name)
    const owner = owners.filter((o) => o.from <= at && at < o.to).pop()
    add(name, params, at, end, {
      async: /\basync\b/.test(m[1]), exported: false, method: true,
      owner: owner?.name ?? null, namedOwner: !!owner?.named,
      hidden: /\b(private|protected)\b/.test(m[1]) || name.startsWith('_'),
    })
  }
}

function extractExports(ctx, out) {
  const { code } = ctx
  const add = (m, name, kind) => {
    if (!inLineString(code, m.index)) out.exports.push(record(ctx, m.index, { name, kind }))
  }
  for (const m of code.matchAll(/(?<![\w$.])export\s+(?:declare\s+)?(default\s+)?(?:abstract\s+)?(?:async\s+)?(function\*?|class|const|let|var|enum|type|interface)\s+([A-Za-z_$][\w$]*)/g)) {
    add(m, m[1] ? 'default' : m[3], m[2].replace('*', ''))
  }
  for (const m of code.matchAll(/(?<![\w$.])export\s+(?:type\s+)?\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()
      if (name) add(m, name, 'binding')
    }
  }
  for (const m of code.matchAll(/(?<![\w$.])export\s+default\s+(?!(?:async\s+)?function\b|class\b)/g)) add(m, 'default', 'value')
  for (const m of code.matchAll(/(?<![\w$.])module\.exports\s*=\s*\{([^}]*)\}/g)) {
    for (const entry of objectEntries(m[1])) if (entry.key) add(m, entry.key, 'binding')
  }
  for (const m of code.matchAll(/(?<![\w$.])(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=[^=]/g)) add(m, m[1], 'binding')
}

function extractTypes(ctx, out) {
  const { code } = ctx
  const declaration = /(?<![\w$.])(export\s+)?(?:declare\s+)?(?:interface\s+([\w$]+)(?:\s*<[^{]*?>)?(?:\s+extends\s+[^{]+?)?\s*|type\s+([\w$]+)(?:\s*<[^=]*?>)?\s*=\s*|(?:const|let)\s+([\w$]+)\s*=\s*z\s*\.\s*object\(\s*)\{/g
  for (const m of code.matchAll(declaration)) {
    if (inLineString(code, m.index)) continue
    const name = m[2] ?? m[3] ?? m[4]
    const schema = !!m[4]
    const open = m.index + m[0].length - 1
    const close = findClosing(code, open)
    const inner = code.slice(open + 1, close === -1 ? code.length : close)
    const fields = new Map()
    let cursor = 0
    for (const part of splitTopLevel(inner, ';,\n')) {
      const field = part.match(/^(?:readonly\s+)?(['"]?)([\w$]+)\1(\?)?\s*:\s*([\s\S]+)$/)
      const position = inner.indexOf(part, cursor)
      cursor = position + part.length
      if (!field) continue
      const type = field[4].replace(/\s+/g, ' ').trim()
      const offset = open + 1 + position
      const line = ctx.at(offset)
      fields.set(field[2], { type, optional: !!field[3] || (schema && /\.(optional|nullish)\(\)/.test(type)), line: line.no, changed: line.changed })
    }
    out.types.push(record(ctx, m.index, { name, kind: schema ? 'schema' : m[2] ? 'interface' : 'type', exported: !!m[1], fields }))
  }
}

// ---------------------------------------------------------------------------
// Server routes, request fields and responses
// ---------------------------------------------------------------------------

const SERVER_RECEIVER = /^(app|router|route|routes|server|fastify|hono|r|v\d+|\w*Router|\w*Routes|\w*App)$/i
export const CLIENT_RECEIVER = /^(axios|api|apiClient|client|http|https|fetcher|ky|got|requests|request|\$http|\w*Client|\w*Api|\w*API)$/
const HANDLER_ARG = /^(async\b|function\b|\(|[\w$]+\s*=>)/
const METHODS = 'get|post|put|patch|delete|head|options|all'

function parseRouteArgs(ctx, open, afterPath) {
  const close = findClosing(ctx.code, open)
  const source = ctx.code.slice(afterPath, close === -1 ? afterPath + 800 : close)
  const args = splitTopLevel(source)
  const handlerIndex = args.findIndex((arg) => HANDLER_ARG.test(arg))
  const middleware = (handlerIndex >= 0 ? args.slice(0, handlerIndex) : args.slice(0, -1))
    .flatMap((arg) => (arg.startsWith('[') ? splitTopLevel(arg.slice(1, -1)) : [arg]))
    .map((arg) => arg.match(/^[\w$.]+/)?.[0])
    .filter(Boolean)
  return { args, handlerIndex, middleware, close }
}

export function nextRoutePath(path) {
  const app = path.match(/(?:^|\/)app\/((?:.*\/)?)route\.(?:m|c)?[jt]sx?$/)
  if (app) {
    const segments = app[1].split('/').filter((s) => s && !/^\(.*\)$/.test(s) && !s.startsWith('@'))
    return `/${segments.map((s) => s.replace(/^\[\.{0,3}(.+?)\]$/, ':$1')).join('/')}`
  }
  const pages = path.match(/(?:^|\/)pages\/(api\/.+?)(?:\/index)?\.(?:m|c)?[jt]sx?$/)
  if (pages) return `/${pages[1].replace(/\[\.{0,3}(.+?)\]/g, ':$1')}`
  return null
}

function extractRoutes(ctx, out, path, lang) {
  const { code } = ctx
  const add = (offset, method, routePath, middleware, extra = {}) =>
    out.routes.push(record(ctx, offset, { method, path: routePath, key: routeKey(method, routePath), middleware, ...extra }))

  if (lang === 'python') {
    for (const m of code.matchAll(/@([\w.]+)\.(get|post|put|patch|delete|route)\(\s*['"]([^'"]*)['"]([^)\n]*)\)/g)) {
      const methods = m[2] === 'route' ? [...(m[4].match(/methods\s*=\s*\[([^\]]*)\]/)?.[1] ?? "'GET'").matchAll(/\w+/g)].map((x) => x[0]) : [m[2]]
      const block = code.slice(m.index, m.index + 400)
      const guards = [...block.matchAll(/@(\w*(?:login|auth|permission)\w*)|Depends\((\w+)\)/gi)].map((x) => x[1] ?? x[2])
      for (const method of methods) add(m.index, method.toUpperCase(), m[3] || '/', guards)
    }
    return
  }

  const call = new RegExp(`(?<![\\w$.])(?:this\\.)?([A-Za-z_$][\\w$]*)\\s*\\.\\s*(${METHODS})\\s*\\(\\s*(['"\`])(\\/[^'"\`\\n]*)\\3`, 'g')
  for (const m of code.matchAll(call)) {
    const [whole, receiver, method, , routePath] = m
    const open = m.index + whole.indexOf('(')
    const { handlerIndex, middleware, args } = parseRouteArgs(ctx, open, m.index + whole.length)
    const isRoute = handlerIndex >= 0 || (SERVER_RECEIVER.test(receiver) && !CLIENT_RECEIVER.test(receiver) && args.length > 0)
    if (!isRoute || /^(describe|test|it)$/.test(receiver)) continue
    add(m.index, method.toUpperCase(), routePath, middleware, { receiver })
  }

  for (const m of code.matchAll(/\.\s*route\(\s*(['"`])(\/[^'"`\n]*)\1\s*\)/g)) {
    let position = m.index + m[0].length
    let chain
    while ((chain = code.slice(position).match(new RegExp(`^\\s*\\.\\s*(${METHODS})\\s*\\(`)))) {
      const open = position + chain[0].length - 1
      const { middleware, close } = parseRouteArgs(ctx, open, open + 1)
      add(position + chain[0].indexOf('.'), chain[1].toUpperCase(), m[2], middleware)
      if (close === -1) break
      position = close + 1
    }
  }

  const controller = code.match(/@Controller\(\s*(?:['"`]([^'"`]*)['"`])?/)
  if (controller || /@(Get|Post|Put|Patch|Delete)\(/.test(code)) {
    for (const m of code.matchAll(/@(Get|Post|Put|Patch|Delete|All)\(\s*(?:['"`]([^'"`]*)['"`])?\s*\)/g)) {
      const full = `/${[controller?.[1], m[2]].filter(Boolean).join('/')}`
      const guards = [...code.slice(Math.max(0, m.index - 200), m.index + 200).matchAll(/@UseGuards\(([^)]*)\)/g)].flatMap((x) => x[1].split(',').map((s) => s.trim()))
      add(m.index, m[1].toUpperCase(), full, guards)
    }
  }

  const nextPath = nextRoutePath(path)
  if (nextPath) {
    for (const m of code.matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE|HEAD)\b/g)) add(m.index, m[1], nextPath, [])
    const fallback = code.match(/export\s+default\s+(?:async\s+)?function/)
    if (fallback) add(fallback.index, 'ALL', nextPath, [])
  }
}

/** The route whose handler most recently opened before `offset`. */
const routeAt = (routes, offset) => {
  let current = null
  for (const route of routes) if (route.offset <= offset && (!current || route.offset > current.offset)) current = route
  return current?.key ?? null
}

/** Keys of the object literal at `at`; `opaque` when the body is not a complete literal. */
function responseShape(code, at, fallbackEnd) {
  const close = code[at] === '{' ? findClosing(code, at) : -1
  if (close === -1) return { keys: [], nested: [], spread: false, opaque: true, end: fallbackEnd }
  const inner = code.slice(at + 1, close)
  const entries = objectEntries(inner)
  return {
    keys: entries.filter((e) => e.key).map((e) => e.key),
    nested: [...new Set([...inner.matchAll(/([\w$]+)\s*:/g)].map((x) => x[1]))],
    spread: entries.some((e) => e.spread !== undefined),
    opaque: false,
    end: close,
  }
}

/** For `const payload = {…}; res.json(payload)`, the offset of that literal. */
function builtObject(code, at, routes, callAt) {
  const variable = code.slice(at).match(/^([A-Za-z_$][\w$]*)\s*\)/)?.[1]
  if (!variable) return null
  const from = routes.filter((r) => r.offset <= callAt).at(-1)?.offset ?? 0
  const scope = code.slice(from, callAt)
  const name = variable.replace(/\$/g, '\\$')
  const literal = [...scope.matchAll(new RegExp(`(?:const|let|var)\\s+${name}(?![\\w$])\\s*(?::[^=\\n]+)?=\\s*\\{`, 'g'))].at(-1)
  // Keys added afterwards are unknown here, so such a payload stays opaque.
  if (!literal || new RegExp(`(?<![\\w$.])${name}\\s*(?:\\.\\s*[\\w$]+|\\[[^\\]]*\\])\\s*=(?!=)|Object\\.assign\\(\\s*${name}(?![\\w$])`).test(scope)) return null
  return from + literal.index + literal[0].length - 1
}

// A handler that takes no response object, such as `async (request, reply) =>`.
const RETURNING_HANDLER = /(?:async\s+)?(?:function\b[^(]*)?\(\s*(?:(?:request|req)(?:\s*:\s*[^,()]+)?(?:\s*,\s*reply(?:\s*:\s*[^,()]+)?)?)?\s*\)(?:\s*:\s*[^={]+?)?\s*(?:=>\s*)?([({])/

/** Fastify handlers answer by returning an object; Express and Hono ignore a plain return value. */
function extractReturnedResponses(ctx, out, routes) {
  const { code } = ctx
  for (const route of routes) {
    if (!route.receiver) continue
    const open = code.indexOf('(', route.offset)
    const close = findClosing(code, open)
    const handler = code.slice(open + 1, close === -1 ? open + 4000 : close).match(RETURNING_HANDLER)
    if (!handler) continue
    const start = open + 1 + handler.index + handler[0].length - 1
    const objects = []
    if (handler[1] === '(') {
      objects.push(start + 1 + code.slice(start + 1).match(/^\s*/)[0].length)
    } else {
      const end = findClosing(code, start)
      let body = code.slice(start + 1, end === -1 ? code.length : end)
      // A return inside a nested function belongs to that function.
      for (const nested of body.matchAll(/(?:=>|\bfunction\b[^{]*)\s*\{/g)) {
        const at = nested.index + nested[0].length - 1
        const stop = findClosing(body, at)
        if (stop !== -1) body = body.slice(0, at + 1) + ' '.repeat(stop - at - 1) + body.slice(stop)
      }
      for (const m of body.matchAll(/(?<![\w$.])return\s*\{/g)) objects.push(start + 1 + m.index + m[0].length - 1)
    }
    for (const at of objects) {
      const { keys, nested, spread, opaque } = responseShape(code, at, at)
      if (!opaque) out.responses.push(record(ctx, at, { route: route.key, keys, nested, spread, opaque, status: null, success: !keys.includes('error') }))
    }
  }
}

function extractResponses(ctx, out, routes) {
  const { code } = ctx
  const call = /(?<![\w$.])(?:(?:res|reply|response)\s*(?:\.\s*(?:status|code)\(\s*(\d{3})\s*\))?\s*\.\s*(?:json|send)|(?:NextResponse|Response)\s*\.\s*json|c\s*\.\s*json)\s*\(/g
  for (const m of code.matchAll(call)) {
    const open = m.index + m[0].length - 1
    const argStart = open + 1 + code.slice(open + 1).match(/^\s*/)[0].length
    const built = builtObject(code, argStart, routes, m.index)
    const { keys, nested, spread, opaque, end } = responseShape(code, built ?? argStart, ctx.lineEnd(open))
    const status = Number(m[1] ?? code.slice(end, end + 80).match(/^\}\s*,\s*\{[^}]*status\s*:\s*(\d{3})/)?.[1] ?? 0) || null
    const success = status ? status < 300 : !keys.includes('error')
    out.responses.push(record(ctx, m.index, { route: routeAt(routes, m.index), keys, nested, spread, opaque, status, success }))
  }
}

function extractRequests(ctx, out, routes) {
  const { code } = ctx
  const add = (offset, field, source, hasDefault) => {
    const escaped = field.replace(/\$/g, '\\$')
    const validated = new RegExp(`if\\s*\\([^\\n]*!\\s*(?:[\\w$]+\\.)*${escaped}(?![\\w$])`).test(code)
    out.requests.push(record(ctx, offset, { route: routeAt(routes, offset), field, source, hasDefault, validated }))
  }
  const destructure = /(?:const|let|var)\s*\{((?:[^{}]|\{[^{}]*\})*)\}\s*(?::\s*[\w<>[\]]+\s*)?=\s*(?:await\s+)?(?:req|request|ctx\.req|ctx\.request)\s*(?:\.\s*(body|query)\b|\.\s*json\(\))/g
  for (const m of code.matchAll(destructure)) {
    for (const part of splitTopLevel(m[1])) {
      const name = part.match(/^[\w$]+/)?.[0]
      if (name) add(m.index, name, m[2] ?? 'body', part.includes('='))
    }
  }
  for (const m of code.matchAll(/(?<![\w$.])(?:req|request|ctx\.request)\s*(?:\?\.|\.)\s*(body|query)\s*(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)/g)) add(m.index, m[2], m[1], false)
  for (const alias of code.matchAll(/(?:const|let|var)\s+([\w$]+)\s*=\s*await\s+(?:req|request)\s*\.\s*json\(\)/g)) {
    for (const m of code.matchAll(new RegExp(`(?<![\\w$.])${alias[1].replace(/\$/g, '\\$')}\\s*(?:\\?\\.|\\.)\\s*([\\w$]+)`, 'g'))) add(m.index, m[1], 'body', false)
  }
}

// ---------------------------------------------------------------------------
// Environment variables, database access and auth
// ---------------------------------------------------------------------------

const IGNORED_ENV = new Set(['NODE_ENV', 'CI', 'HOME', 'PATH', 'MODE', 'DEV', 'PROD', 'SSR', 'BASE_URL'])
const ENV_PATTERNS = [
  /process\.env\.([A-Za-z_]\w*)/g,
  /process\.env\[\s*['"]([A-Za-z_]\w*)['"]\s*\]/g,
  /import\.meta\.env\.([A-Z_]\w*)/g,
  /Deno\.env\.get\(\s*['"]([A-Za-z_]\w*)['"]\s*\)/g,
  /os\.environ(?:\.get\(|\[)\s*['"]([A-Za-z_]\w*)['"]/g,
  /os\.getenv\(\s*['"]([A-Za-z_]\w*)['"]/g,
  /(?<![\w$.])env\(\s*['"]([A-Z_]\w*)['"]\s*\)/g,
]

function extractEnv(ctx, out) {
  const { code } = ctx
  const add = (offset, name, fallback) => {
    if (!IGNORED_ENV.has(name)) out.env.push(record(ctx, offset, { name, fallback }))
  }
  for (const pattern of ENV_PATTERNS) {
    for (const m of code.matchAll(pattern)) add(m.index, m[1], /^['"\]\)]*!?\s*(\?\?|\|\|)/.test(code.slice(m.index + m[0].length, m.index + m[0].length + 8)))
  }
  for (const m of code.matchAll(/(?:const|let|var)\s*\{([^{}]*)\}\s*=\s*process\.env/g)) {
    for (const part of splitTopLevel(m[1])) {
      const name = part.match(/^[\w$]+/)?.[0]
      if (name) add(m.index, name, part.includes('='))
    }
  }
}

const PRISMA_OPS = 'findUniqueOrThrow|findUnique|findFirstOrThrow|findFirst|findMany|createManyAndReturn|createMany|create|updateMany|update|upsert|deleteMany|delete|count|aggregate|groupBy'
const PRISMA_OPERATORS = new Set([
  'where', 'data', 'select', 'include', 'orderBy', 'take', 'skip', 'cursor', 'distinct', 'equals', 'in', 'notIn', 'lt', 'lte',
  'gt', 'gte', 'contains', 'startsWith', 'endsWith', 'mode', 'AND', 'OR', 'NOT', 'some', 'every', 'none', 'is', 'isNot',
  'create', 'connect', 'connectOrCreate', 'set', 'increment', 'decrement', 'by', 'update', 'upsert', 'delete', 'disconnect',
  '_count', '_sum', '_avg', '_min', '_max',
])

function collectKeys(source, into) {
  if (source.startsWith('[')) {
    for (const item of splitTopLevel(source.slice(1, source.lastIndexOf(']')))) collectKeys(item, into)
    return
  }
  if (!source.startsWith('{')) return
  const close = findClosing(source, 0)
  for (const entry of objectEntries(source.slice(1, close === -1 ? source.length : close))) {
    if (entry.key && !PRISMA_OPERATORS.has(entry.key)) into.add(entry.key)
    if (entry.value && /^[[{]/.test(entry.value)) collectKeys(entry.value, into)
  }
}

const opKind = (op) => (/^(find|count|aggregate|groupBy|select)/.test(op) ? 'read' : /^(delete|del|truncate)/.test(op) ? 'delete' : 'write')

const SQL_KEYWORDS = new Set([
  'select', 'from', 'where', 'and', 'or', 'not', 'null', 'is', 'in', 'on', 'join', 'inner', 'left', 'right', 'full', 'outer',
  'group', 'order', 'by', 'limit', 'offset', 'as', 'insert', 'into', 'values', 'update', 'set', 'delete', 'returning', 'having',
  'union', 'all', 'distinct', 'case', 'when', 'then', 'else', 'end', 'count', 'sum', 'avg', 'min', 'max', 'coalesce', 'like',
  'ilike', 'between', 'exists', 'with', 'asc', 'desc', 'true', 'false', 'interval', 'now', 'date_trunc', 'extract', 'cast',
])

export function looksLikeSql(text) {
  return /^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\b[\s\S]*\b(FROM|INTO|SET)\b/i.test(text) || /\b(SELECT\s[\s\S]+?\sFROM|INSERT\s+INTO|DELETE\s+FROM)\b/.test(text)
}

export function sqlReferences(sql) {
  const tables = []
  const pattern = /\b(delete\s+from|insert\s+into|from|join|update)\s+(?:only\s+)?"?([A-Za-z_][\w.]*)"?(?:\s+(?:as\s+)?([A-Za-z_]\w*))?/gi
  for (const m of sql.matchAll(pattern)) {
    const verb = m[1].toLowerCase()
    const alias = m[3] && !SQL_KEYWORDS.has(m[3].toLowerCase()) ? m[3] : null
    tables.push({ name: m[2], alias, op: verb.startsWith('insert') ? 'insert' : verb.startsWith('delete') ? 'delete' : verb === 'update' ? 'update' : 'select' })
  }
  const identifiers = []
  const stripped = sql.replace(/'[^']*'/g, "''").replace(/\$\{[^}]*\}/g, ' ')
  for (const m of stripped.matchAll(/(?<![\w.:$])(?:([A-Za-z_]\w*)\.)?([A-Za-z_]\w*)(?!\w|\s*\()/g)) {
    if (!SQL_KEYWORDS.has(m[2].toLowerCase())) identifiers.push({ qualifier: m[1] ?? null, name: m[2] })
  }
  return { tables, identifiers }
}

function stringLiterals(code) {
  const literals = []
  for (let i = 0; i < code.length; i++) {
    const c = code[i]
    if (c !== '"' && c !== "'" && c !== '`') continue
    const end = skipString(code, i)
    if (end > i + 1) literals.push({ offset: i, value: code.slice(i + 1, end - 1) })
    i = end - 1
  }
  return literals
}

function extractDatabase(ctx, out, routes, lang) {
  const code = lang === 'python' ? ctx.code.replace(/"""|'''/g, '`  ') : ctx.code
  const add = (offset, data) => out.db.push(record(ctx, offset, { route: routeAt(routes, offset), fields: [], dataKeys: [], whereKeys: [], ...data }))

  const prisma = new RegExp(`(?<![\\w$])(?:this\\.|ctx\\.)?(?:prisma|db|tx)\\s*\\.\\s*([a-z]\\w*)\\s*\\.\\s*(${PRISMA_OPS})\\s*\\(`, 'g')
  for (const m of code.matchAll(prisma)) {
    const [, table, op] = m
    const open = m.index + m[0].length - 1
    const close = findClosing(code, open)
    const argument = code.slice(open + 1, close === -1 ? open + 800 : close).trim()
    const fields = new Set()
    const dataKeys = []
    const whereKeys = new Set()
    let dataKnown = false
    if (argument.startsWith('{')) {
      const end = findClosing(argument, 0)
      for (const entry of objectEntries(argument.slice(1, end === -1 ? argument.length : end))) {
        if (!entry.key) continue
        if (entry.key === 'data' || entry.key === 'create') {
          if (entry.value.startsWith('{')) {
            const inner = objectEntries(entry.value.slice(1, -1))
            dataKnown = !inner.some((e) => e.spread !== undefined)
            for (const field of inner) if (field.key) dataKeys.push(field.key)
          }
        }
        if (entry.key === 'where') collectKeys(entry.value, whereKeys)
        if (/^[[{]/.test(entry.value ?? '')) collectKeys(entry.value, fields)
      }
    }
    const statementStart = code.lastIndexOf('\n', m.index) + 1
    const snippet = close === -1 ? undefined : code.slice(statementStart, close + 1).trim().replace(/\s*\n\s*/g, ' ').replace(/,\s*\}/g, ' }')
    add(m.index, { table, op, kind: opKind(op), via: 'prisma', fields: [...fields], dataKeys, dataKnown, whereKeys: [...whereKeys], snippet, changed: ctx.changedBetween(m.index, close === -1 ? m.index : close) })
  }

  for (const m of code.matchAll(/\.\s*from\(\s*([a-z]\w*)\s*\)/g)) {
    if (/(Array|Buffer|Object)\s*$/.test(code.slice(Math.max(0, m.index - 10), m.index))) continue
    if (/\bselect\b/i.test(code.slice(Math.max(0, m.index - 200), m.index))) add(m.index, { table: m[1], op: 'select', kind: 'read', via: 'drizzle' })
  }
  for (const m of code.matchAll(/(?<![\w$.])(?:db|tx)\s*\.\s*(insert|update|delete)\(\s*([a-z]\w*)\s*\)/g)) add(m.index, { table: m[2], op: m[1], kind: opKind(m[1]), via: 'drizzle' })
  for (const m of code.matchAll(/(?<![\w$.])(?:knex|db)\(\s*(['"`])([a-z_]\w*)\1\s*\)(\s*\.\s*\w+)?/g)) {
    const op = m[3]?.replace(/[\s.]/g, '') ?? 'select'
    add(m.index, { table: m[2], op, kind: /insert|update/.test(op) ? 'write' : /del/.test(op) ? 'delete' : 'read', via: 'knex' })
  }

  for (const { offset, value } of stringLiterals(code)) {
    if (!looksLikeSql(value)) continue
    const { tables, identifiers } = sqlReferences(value)
    const aliases = new Map(tables.map((t) => [t.alias ?? t.name, t.name]))
    for (const t of tables) add(offset, { table: t.name, op: t.op, kind: opKind(t.op), via: 'sql', identifiers, aliases, statement: value.trim().replace(/\s+/g, ' ') })
  }
}

/** Does this database access reference the column (by any naming convention)? */
export function referencesColumn(access, table, column, tableMatch) {
  const wanted = columnKey(column)
  if (access.via === 'sql') {
    return access.identifiers.some((id) => {
      if (columnKey(id.name) !== wanted) return false
      if (!id.qualifier) return true
      return tableMatch(access.aliases.get(id.qualifier) ?? id.qualifier, table)
    })
  }
  return [...access.fields, ...access.dataKeys, ...access.whereKeys].some((field) => columnKey(field) === wanted)
}

function extractAuth(ctx, out) {
  const { code } = ctx
  for (const m of code.matchAll(/headers\s*(?:\?\.|\.)\s*authorization\b|headers\s*\[\s*['"]authorization['"]\s*\]|(?:headers\.get|\.header|req\.get)\(\s*['"]authorization['"]/gi)) {
    out.auth.push(record(ctx, m.index, { transport: 'header' }))
  }
  for (const m of code.matchAll(/(?:req|request|ctx\.request)\s*(?:\?\.|\.)\s*(?:signedCookies|cookies)\s*(?:\?\.|\.)\s*([\w$]+)|cookies(?:\(\))?\s*\.\s*get\(\s*['"]([\w.-]+)['"]/g)) {
    const name = m[2] ?? (m[1] === 'get' ? null : m[1])
    if (name) out.auth.push(record(ctx, m.index, { transport: 'cookie', name }))
  }
  for (const m of code.matchAll(/(?<![\w$])(?:app|router|server|\w*Router)\s*\.\s*use\(\s*(['"`])(\/[^'"`\n]*)\1\s*,\s*([\w$]+)/g)) {
    out.mounts.push(record(ctx, m.index, { prefix: m[2], ident: m[3] }))
  }
  for (const m of code.matchAll(/(?<![\w$.])(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*\w+\s*)?=\s*(['"`][^'"`\n]*['"`]|\d+(?:\s*\*\s*\d+)*)\s*;?/g)) {
    out.constants.push(record(ctx, m.index, { name: m[1], value: m[2].replace(/^['"`]|['"`]$/g, '') }))
  }
  for (const m of code.matchAll(/expiresIn\s*:\s*([\w$]+|['"`][^'"`\n]*['"`]|\d+(?:\s*\*\s*\d+)*)/g)) {
    out.expiries.push(record(ctx, m.index, { raw: m[1] }))
  }
}

export const emptySymbols = () => ({
  imports: [], functions: [], exports: [], types: [], routes: [], responses: [], requests: [], env: [], db: [],
  auth: [], mounts: [], constants: [], expiries: [],
})

/** Top-level functions and classes are importable; indented defs belong to the class above them. */
function extractPythonSymbols(ctx, out) {
  const classes = [...ctx.code.matchAll(/^class\s+(\w+)/gm)]
  for (const m of classes) {
    if (!m[1].startsWith('_')) out.exports.push(record(ctx, m.index, { name: m[1], kind: 'class' }))
  }
  for (const m of ctx.code.matchAll(/^([ \t]*)(async[ \t]+)?def\s+(\w+)\s*\(([^)]*)\)/gm)) {
    const [, indent, isAsync, name, params] = m
    const owner = indent ? classes.filter((c) => c.index < m.index).pop()?.[1] ?? null : null
    if (indent && !owner) continue
    const hidden = name.startsWith('_')
    out.functions.push(record(ctx, m.index, {
      name, params: parseParams(params), async: !!isAsync, exported: !indent && !hidden,
      ...(indent ? { method: true, owner, hidden } : {}),
    }))
    if (!indent && !hidden) out.exports.push(record(ctx, m.index, { name, kind: 'function' }))
  }
}

/** Extract every symbol from one segment into `out`. */
export function extractSegment(segment, path, lang, out = emptySymbols()) {
  const ctx = prepare(segment, lang)
  if (lang === 'js' || lang === 'python') {
    const routes = []
    const local = { routes }
    extractRoutes(ctx, local, path, lang)
    routes.sort((a, b) => a.offset - b.offset)
    extractImports(ctx, out)
    if (lang === 'js') {
      extractFunctions(ctx, out)
      extractExports(ctx, out)
      extractTypes(ctx, out)
      extractResponses(ctx, out, routes)
      extractReturnedResponses(ctx, out, routes)
      extractRequests(ctx, out, routes)
      extractAuth(ctx, out)
    } else {
      extractPythonSymbols(ctx, out)
    }
    out.routes.push(...routes)
    extractEnv(ctx, out)
    extractDatabase(ctx, out, routes, lang)
  } else if (lang === 'prisma') {
    extractEnv(ctx, out)
  }
  return out
}

/**
 * Call sites of `name(...)` in a list of { text, no } lines, with their argument lists.
 * Pass `receivers` to find method calls instead: `receiver.name(...)` for one of those names.
 */
export function findCallSites(lines, name, { receivers } = {}) {
  const code = maskComments(lines.map((line) => line.text).join('\n'), 'js')
  const starts = lineStarts(code)
  const calls = []
  const prefix = receivers ? '(?<![\\w$.])((?:[\\w$]+\\s*\\??\\.\\s*)+)' : '(?<![\\w$.])'
  for (const m of code.matchAll(new RegExp(`${prefix}${name.replace(/\$/g, '\\$')}\\s*\\(`, 'g'))) {
    const before = code.slice(Math.max(0, m.index - 12), m.index)
    if (/\bfunction\s*\*?\s*$/.test(before)) continue
    if (receivers && !receivers.has(m[1].match(/([\w$]+)\s*\??\.\s*$/)[1])) continue
    const open = m.index + m[0].length - 1
    const close = findClosing(code, open)
    if (close === -1) continue
    const line = lines[lineAt(starts, m.index)]
    calls.push({ args: splitTopLevel(code.slice(open + 1, close)), line: line.no, text: line.text.trim(), awaited: /\bawait\s+$/.test(before) })
  }
  return calls
}

/** Every hunk of one side of a file. Offsets are only meaningful within a segment. */
export function extractSide(segments, path, lang) {
  const out = emptySymbols()
  for (const segment of segments) {
    const before = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.length]))
    extractSegment(segment, path, lang, out)
    for (const [key, list] of Object.entries(out)) for (let i = before[key]; i < list.length; i++) list[i].hunk = segment.index
  }
  return out
}
