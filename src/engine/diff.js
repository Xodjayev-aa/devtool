import { basename } from './lex.js'

const LANGUAGES = {
  js: 'js', jsx: 'js', ts: 'js', tsx: 'js', mjs: 'js', cjs: 'js', mts: 'js', cts: 'js', vue: 'js', svelte: 'js',
  sql: 'sql', prisma: 'prisma', py: 'python', yml: 'config', yaml: 'config', toml: 'config', json: 'json',
}

export function languageOf(path) {
  const name = basename(path).toLowerCase()
  if (name.startsWith('.env') || name.endsWith('.env') || name === 'dockerfile') return 'config'
  return LANGUAGES[name.split('.').pop()] ?? 'text'
}

const GENERATED_PATH = /(^|\/)(generated|__generated__|__snapshots__)\/|\/migrations\/snapshots\/|\.(generated|gen)\.\w+$|\.min\.(js|css)$|(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock|poetry\.lock)$/i
const GENERATED_HEADER = /@generated\b|\bGENERATED FILE\b|\b(auto|automatically)[- ]?generated\b/i

/**
 * Lockfiles and codegen output are noise: the source that produced them is what gets
 * reviewed. SQL and Prisma files are never skipped, so no migration can hide this way.
 */
export function isGeneratedFile(file) {
  if (file.language === 'sql' || file.language === 'prisma') return false
  if (GENERATED_PATH.test(file.path)) return true
  return file.hunks.some((h) => h.lines.some((l) => (l.newNo ?? l.oldNo) <= 5 && GENERATED_HEADER.test(l.text)))
}

export const isTestPath = (path) => /(\.|_|-)(test|spec)\.\w+$|(^|\/)(__tests__|tests?|e2e|spec)\//i.test(path)

const FILE_MARKER = /^\s*(?:\/\/|#|--)\s*(?:={2,}\s*)?file:\s*([^\s=]+)\s*(?:={2,})?\s*$/i

/**
 * Split a bundle of files separated by `// === file: path ===` markers.
 * Text before the first marker is returned under `fallbackPath`.
 */
export function splitBundle(text, fallbackPath) {
  const files = []
  let current = null
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  for (const line of lines) {
    const marker = line.match(FILE_MARKER)
    if (marker) {
      current = { path: marker[1].replace(/^\.\//, ''), lines: [] }
      files.push(current)
      continue
    }
    if (!current) {
      if (!line.trim()) continue
      current = { path: fallbackPath ?? guessPath(text), lines: [] }
      files.push(current)
    }
    current.lines.push(line)
  }
  return files.map(({ path, lines: body }) => {
    while (body.length && !body[body.length - 1].trim()) body.pop()
    return { path, content: body.join('\n'), language: languageOf(path) }
  })
}

function guessPath(text) {
  if (/^\s*(ALTER|CREATE|DROP|INSERT|UPDATE|DELETE|TRUNCATE)\s/im.test(text)) return 'pasted-snippet.sql'
  if (/^\s*model\s+\w+\s*\{/m.test(text)) return 'schema.prisma'
  if (/^\s*(def |from \w+ import |import \w+$)/m.test(text)) return 'pasted-snippet.py'
  return 'pasted-snippet.ts'
}

function cleanPath(raw) {
  const path = raw.split('\t')[0].trim().replace(/^"|"$/g, '')
  if (path === '/dev/null') return null
  return path.replace(/^[ab]\//, '')
}

function readHunk(lines, index, file, header) {
  let oldNo = Number(header[1])
  let newNo = Number(header[3])
  let oldLeft = header[2] === undefined ? 1 : Number(header[2])
  let newLeft = header[4] === undefined ? 1 : Number(header[4])
  const hunk = { header: header[5] ?? '', oldStart: oldNo, newStart: newNo, lines: [] }
  file.hunks.push(hunk)

  let i = index + 1
  for (; i < lines.length; i++) {
    const line = lines[i]
    const counting = oldLeft > 0 || newLeft > 0
    const startsNextSection =
      line.startsWith('diff --git ') || line.startsWith('@@') || line === '-- ' || (line.startsWith('--- ') && lines[i + 1]?.startsWith('+++ '))
    if (!counting && (startsNextSection || line === '')) break
    const tag = line[0] ?? ' '
    if (tag === '\\') continue
    if (tag === '+') {
      hunk.lines.push({ type: '+', text: line.slice(1), newNo: newNo++ })
      newLeft--
      file.additions++
    } else if (tag === '-') {
      hunk.lines.push({ type: '-', text: line.slice(1), oldNo: oldNo++ })
      oldLeft--
      file.deletions++
    } else if (tag === ' ') {
      hunk.lines.push({ type: ' ', text: line.slice(1), oldNo: oldNo++, newNo: newNo++ })
      oldLeft--
      newLeft--
    } else break
  }
  return i - 1
}

/**
 * Parse a unified / git diff. Input without any hunks is treated as a code
 * snippet where every line counts as newly added.
 */
export function parseDiff(input) {
  const text = input.replace(/\r\n?/g, '\n')
  if (!/^@@ .*@@/m.test(text) && !/^diff --git /m.test(text)) {
    const files = splitBundle(text).map(({ path, content, language }) => {
      const lines = content.split('\n').map((line, i) => ({ type: '+', text: line, newNo: i + 1 }))
      return { path, oldPath: path, status: 'snippet', language, additions: lines.length, deletions: 0, hunks: [{ header: '', oldStart: 0, newStart: 1, lines }] }
    })
    return { isDiff: false, files, skipped: [] }
  }

  const lines = text.split('\n')
  const files = []
  let file = null
  const start = (path) => {
    file = { path, oldPath: path, status: 'modified', hunks: [], additions: 0, deletions: 0 }
    files.push(file)
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    let match
    if ((match = line.match(/^diff --git "?a\/(.+?)"? "?b\/(.+?)"?$/))) {
      start(match[2])
      file.oldPath = match[1]
      file.fromGitHeader = true
      continue
    }
    if (line.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) {
      const oldPath = cleanPath(line.slice(4))
      const newPath = cleanPath(lines[i + 1].slice(4))
      if (!file || !file.fromGitHeader || file.hunks.length) start(newPath ?? oldPath ?? 'unknown')
      if (oldPath === null) file.status = 'added'
      else file.oldPath = oldPath
      if (newPath === null) {
        file.status = 'deleted'
        file.path = oldPath
      } else file.path = newPath
      i++
      continue
    }
    if ((match = line.match(/^@@+ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@+ ?(.*)$/))) {
      if (!file) start('pasted-snippet.ts')
      i = readHunk(lines, i, file, match)
      continue
    }
    if (!file) continue
    if (line.startsWith('Binary files ') || line === 'GIT binary patch') file.binary = true
    else if (line.startsWith('new file mode')) file.status = 'added'
    else if (line.startsWith('deleted file mode')) file.status = 'deleted'
    else if (line.startsWith('rename from ')) {
      file.status = 'renamed'
      file.oldPath = line.slice(12).trim()
    } else if (line.startsWith('rename to ')) file.path = line.slice(10).trim()
  }

  const parsed = []
  // Binary and mode-only changes have nothing to read; they are listed, not analyzed.
  const skipped = []
  for (const { fromGitHeader: _, ...f } of files) {
    if (f.hunks.length || f.status !== 'modified') parsed.push({ ...f, language: languageOf(f.path) })
    else skipped.push({ path: f.path, reason: f.binary ? 'binary' : 'no content change' })
  }
  return { isDiff: true, files: parsed, skipped }
}

/** One segment per hunk for the chosen side; the hunk header gives surrounding context. */
export function segmentsOf(file, side) {
  const skip = side === 'old' ? '+' : '-'
  return file.hunks.map((hunk, index) => ({
    side,
    index,
    header: hunk.header,
    start: side === 'old' ? hunk.oldStart : hunk.newStart,
    lines: hunk.lines
      .filter((line) => line.type !== skip)
      .map((line) => ({ text: line.text, no: side === 'old' ? line.oldNo : line.newNo, changed: line.type !== ' ' })),
  }))
}
