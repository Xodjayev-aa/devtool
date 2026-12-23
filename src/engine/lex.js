// Dependency-free lexing helpers shared by every extractor. These are not a full
// parser: they track just enough (strings, comments, regex literals, brackets)
// to make pattern matching on partial diff hunks reliable.

const QUOTES = '"\'`'
const REGEX_PREFIX = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '~', '^', '>'])
const REGEX_KEYWORDS = /\b(return|typeof|case|in|of|delete|void|throw|new|yield|await)\s*$/

/** True when `offset` sits inside a string that opens and closes on its own line: quoted code, not a declaration. */
export function inLineString(code, offset) {
  for (let i = code.lastIndexOf('\n', offset) + 1; i < offset; i++) {
    if (!`'"\``.includes(code[i])) continue
    const end = skipString(code, i)
    // A string running past the line may be a hunk that starts inside a template literal, so do not trust it.
    if (end > offset) return !code.slice(i, end).includes('\n')
    if (end > i + 1) i = end - 1
  }
  return false
}

export function skipString(code, start) {
  const quote = code[start]
  for (let i = start + 1; i < code.length; i++) {
    const c = code[i]
    if (c === '\\') {
      i++
      continue
    }
    // An unterminated quote (e.g. an apostrophe in JSX text) is a plain character.
    if (quote !== '`' && c === '\n') break
    if (c === quote) return i + 1
    if (quote === '`' && c === '$' && code[i + 1] === '{') {
      const end = matchTemplateBrace(code, i + 1)
      if (end === -1) break
      i = end
    }
  }
  return start + 1
}

function matchTemplateBrace(code, open) {
  let depth = 0
  for (let i = open; i < code.length; i++) {
    const c = code[i]
    if (QUOTES.includes(c)) {
      i = skipString(code, i) - 1
      continue
    }
    if (c === '{') depth++
    else if (c === '}' && --depth === 0) return i
  }
  return -1
}

function skipRegex(code, start) {
  let inClass = false
  for (let i = start + 1; i < code.length; i++) {
    const c = code[i]
    if (c === '\\') {
      i++
      continue
    }
    if (c === '\n') return start
    if (c === '[') inClass = true
    else if (c === ']') inClass = false
    else if (c === '/' && !inClass) return i + 1
  }
  return start
}

function looksLikeRegex(code, i, lastSignificant) {
  if (code[i - 1] === '<') return false // JSX closing tag
  if (REGEX_PREFIX.has(lastSignificant)) return true
  return REGEX_KEYWORDS.test(code.slice(Math.max(0, i - 12), i))
}

const COMMENT_SYNTAX = {
  js: { line: ['//'], block: true, quotes: '"\'`', regex: true },
  sql: { line: ['--'], block: true, quotes: '\'"' },
  python: { line: ['#'], block: false, quotes: '\'"`' },
  prisma: { line: ['//'], block: true, quotes: '"' },
  config: { line: ['#'], block: false, quotes: '\'"' },
}

/** Replace comments with spaces while keeping every offset and newline intact. */
export function maskComments(code, lang = 'js') {
  const syntax = COMMENT_SYNTAX[lang] ?? COMMENT_SYNTAX.js
  const out = code.split('')
  const blank = (from, to) => {
    for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' '
  }
  let last = ''
  for (let i = 0; i < code.length; i++) {
    const c = code[i]
    if (syntax.line.some((token) => code.startsWith(token, i))) {
      let end = code.indexOf('\n', i)
      if (end === -1) end = code.length
      blank(i, end)
      i = end - 1
      continue
    }
    if (syntax.block && c === '/' && code[i + 1] === '*') {
      const close = code.indexOf('*/', i + 2)
      const end = close === -1 ? code.length : close + 2
      blank(i, end)
      i = end - 1
      continue
    }
    if (syntax.quotes.includes(c)) {
      i = skipString(code, i) - 1
      last = c
      continue
    }
    if (syntax.regex && c === '/' && looksLikeRegex(code, i, last)) {
      const end = skipRegex(code, i)
      if (end > i) {
        i = end - 1
        last = '/'
        continue
      }
    }
    if (c !== ' ' && c !== '\t' && c !== '\n' && c !== '\r') last = c
  }
  return out.join('')
}

const CLOSERS = { '(': ')', '[': ']', '{': '}' }

/** Index of the bracket closing the one at `open`, or -1 when the fragment ends first. */
export function findClosing(code, open) {
  const opener = code[open]
  const closer = CLOSERS[opener]
  if (!closer) return -1
  let depth = 0
  let last = ''
  for (let i = open; i < code.length; i++) {
    const c = code[i]
    if (QUOTES.includes(c)) {
      i = skipString(code, i) - 1
      last = c
      continue
    }
    if (c === '/' && looksLikeRegex(code, i, last)) {
      const end = skipRegex(code, i)
      if (end > i) {
        i = end - 1
        last = '/'
        continue
      }
    }
    if (c === opener) depth++
    else if (c === closer && --depth === 0) return i
    if (c !== ' ' && c !== '\n' && c !== '\t' && c !== '\r') last = c
  }
  return -1
}

/** Split on separators that are not nested inside brackets, generics or strings. */
export function splitTopLevel(source, separators = ',') {
  const parts = []
  let depth = 0
  let angle = 0
  let start = 0
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if (QUOTES.includes(c)) {
      i = skipString(source, i) - 1
      continue
    }
    if (c === '(' || c === '[' || c === '{') depth++
    else if (c === ')' || c === ']' || c === '}') depth--
    else if (c === '<' && /[\w$]/.test(source[i - 1] ?? '') && source[i + 1] !== '=' && source[i + 1] !== ' ') angle++
    else if (c === '>' && angle > 0 && source[i - 1] !== '=') angle--
    else if (separators.includes(c) && depth <= 0 && angle === 0) {
      parts.push(source.slice(start, i))
      start = i + 1
    }
  }
  parts.push(source.slice(start))
  return parts.map((part) => part.trim()).filter(Boolean)
}

/** Top-level entries of an object literal body (the text between the braces). */
export function objectEntries(inner) {
  return splitTopLevel(inner)
    .map((part) => {
      if (part.startsWith('...')) return { key: null, spread: part.slice(3).trim() }
      const match = part.match(/^(?:async\s+)?(['"]?)([\w$-]+)\1\s*\??\s*(:|\(|=|$)/)
      if (!match) return null
      const [, , key, punct] = match
      const value = punct === ':' ? part.slice(match[0].length).trim() : punct === '(' ? 'function' : key
      return { key, value, shorthand: punct === '' || punct === '=' }
    })
    .filter(Boolean)
}

export function lineStarts(text) {
  const starts = [0]
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1)
  return starts
}

export function lineAt(starts, offset) {
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (starts[mid] <= offset) low = mid
    else high = mid - 1
  }
  return low
}

export function words(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase())
}

/** 0..1 similarity of two identifiers, used to pair removals with additions (renames). */
export function similarity(a, b) {
  const wa = new Set(words(a))
  const wb = new Set(words(b))
  if (!wa.size || !wb.size) return 0
  let shared = 0
  for (const word of wa) if (wb.has(word)) shared++
  let score = shared / Math.max(wa.size, wb.size)
  const la = a.toLowerCase()
  const lb = b.toLowerCase()
  if (Math.min(la.length, lb.length) >= 4 && (la.includes(lb) || lb.includes(la))) score = Math.max(score, 0.6)
  return score
}

/** Pair each removed name with its most similar added name (greedy, above threshold). */
export function pairRenames(removed, added, threshold = 0.45) {
  const pairs = new Map()
  const taken = new Set()
  const candidates = []
  removed.forEach((from, i) => added.forEach((to, j) => candidates.push({ from, to, score: similarity(from, to), order: i * 1000 + j })))
  candidates.sort((x, y) => y.score - x.score || x.order - y.order)
  for (const { from, to, score } of candidates) {
    if (score < threshold || pairs.has(from) || taken.has(to)) continue
    pairs.set(from, to)
    taken.add(to)
  }
  return pairs
}

export const dirname = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
export const basename = (path) => path.slice(path.lastIndexOf('/') + 1)
export const stripExt = (path) => path.replace(/\.(m|c)?[jt]sx?$|\.py$/, '')

export function joinPath(dir, relative) {
  const parts = dir ? dir.split('/') : []
  for (const segment of relative.split('/')) {
    if (segment === '.' || segment === '') continue
    if (segment === '..') parts.pop()
    else parts.push(segment)
  }
  return parts.join('/')
}

export function relativePath(fromDir, toPath) {
  const from = fromDir ? fromDir.split('/') : []
  const to = toPath.split('/')
  let shared = 0
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared++
  const up = from.slice(shared).map(() => '..')
  const down = to.slice(shared)
  const joined = [...up, ...down].join('/')
  return joined.startsWith('.') ? joined : `./${joined}`
}

// Graph building asks about every pair of changed files, so each path is normalised only once.
const memo = (compute, limit = 50_000) => {
  const cache = new Map()
  return (key) => {
    let value = cache.get(key)
    if (value === undefined) {
      if (cache.size >= limit) cache.clear()
      cache.set(key, (value = compute(key)))
    }
    return value
  }
}
const moduleId = memo((path) => stripExt(path).replace(/\/index$/, ''))
const moduleForms = memo((path) => [moduleId(path), moduleId(path).replace(/(^|\/)src\//, '$1')])
const relativeId = memo((joined) => {
  const [dir, specifier] = joined.split('\0')
  return moduleId(joinPath(dir, specifier))
})
/** Path aliases and workspace packages: "@/lib/x", "~/x", "@acme/api/auth/token". */
const aliasSuffix = memo((specifier) => {
  const alias = specifier.replace(/^(@\/|~\/|#\/?)/, '').replace(/^@[\w.-]+\//, '')
  if (alias === specifier && !specifier.includes('/')) return null
  const segments = stripExt(alias).split('/').filter(Boolean)
  return segments.length < 2 ? null : segments.join('/')
})

/** Does `specifier` imported from `importer` point at the file `target`? */
export function importResolvesTo(specifier, importer, target) {
  if (specifier.startsWith('.')) return relativeId(`${dirname(importer)}\0${specifier}`) === moduleId(target)
  const suffix = aliasSuffix(specifier)
  return suffix !== null && moduleForms(target).some((candidate) => candidate === suffix || candidate.endsWith(`/${suffix}`))
}

export function normalizeRoutePath(path) {
  return `/${path}`
    .replace(/\/{2,}/g, '/')
    .replace(/\$\{[^}]*\}/g, ':param')
    .replace(/\{[\w]+\}|\[\.{0,3}[\w]+\]|<(?:\w+:)?\w+>/g, ':param')
    .replace(/:[A-Za-z_]\w*\??/g, ':param')
    .replace(/\?.*$/, '')
    .replace(/(.)\/$/, '$1')
}

export const routeKey = (method, path) => `${method.toUpperCase()} ${normalizeRoutePath(path)}`

export function singular(word) {
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`
  if (word.endsWith('ses') || word.endsWith('xes')) return word.slice(0, -2)
  if (word.endsWith('s') && !word.endsWith('ss') && !word.endsWith('us')) return word.slice(0, -1)
  return word
}

/** `public.order_items`, `OrderItem` and `orderItem` all normalise to `orderitem`. */
export const tableKey = (name) => singular(String(name).replace(/["`]/g, '').split('.').pop().toLowerCase().replace(/_/g, ''))
export const columnKey = (name) => String(name).replace(/["`]/g, '').toLowerCase().replace(/_/g, '')
