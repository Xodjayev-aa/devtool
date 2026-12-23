// Turns parsed hunks into the rows the diff viewer draws.

/** A patch with several commits lists a file once per commit; the viewer shows it once. */
export function groupFiles(files) {
  const byPath = new Map()
  for (const file of files) {
    const seen = byPath.get(file.path)
    if (!seen) byPath.set(file.path, { ...file, parts: 1 })
    else {
      seen.hunks = [...seen.hunks, ...file.hunks]
      seen.additions += file.additions
      seen.deletions += file.deletions
      seen.status = seen.status === 'added' ? 'added' : file.status
      seen.parts += 1
    }
  }
  return [...byPath.values()]
}

/** A file from the repo context, shown as unchanged lines. */
export function contextFile({ path, content }) {
  const lines = content.split('\n').map((text, i) => ({ type: ' ', text, oldNo: i + 1, newNo: i + 1 }))
  return { path, oldPath: path, status: 'context', additions: 0, deletions: 0, hunks: [{ header: '', oldStart: 1, newStart: 1, lines }] }
}

/** The changed middle of two versions of a line, or null when they share too little to matter. */
export function intraline(before, after) {
  if (before === after) return null
  const limit = Math.min(before.length, after.length)
  let start = 0
  while (start < limit && before[start] === after[start]) start++
  let end = 0
  while (end < limit - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  const shared = start + end
  if (shared < Math.max(before.length, after.length) * 0.35 || !before.slice(0, start).trim()) return null
  return { before: [start, before.length - end], after: [start, after.length - end] }
}

/** Runs of removed and added lines, paired in order. */
function blocks(lines) {
  const out = []
  let i = 0
  while (i < lines.length) {
    if (lines[i].type === ' ') {
      out.push({ context: lines[i++] })
      continue
    }
    const removed = []
    const added = []
    while (i < lines.length && lines[i].type !== ' ') (lines[i].type === '-' ? removed : added).push(lines[i++])
    const marks = new Map()
    for (let j = 0; j < Math.min(removed.length, added.length); j++) {
      const change = intraline(removed[j].text, added[j].text)
      if (change) marks.set(removed[j], change.before).set(added[j], change.after)
    }
    out.push({ removed, added, marks })
  }
  return out
}

/** `split` pairs old and new side by side; `unified` lists removals then additions. */
export function diffRows(file, mode) {
  const rows = []
  file.hunks.forEach((hunk, index) => {
    if (file.status !== 'context' && file.status !== 'snippet') rows.push({ kind: 'hunk', key: `h${index}`, hunk })
    for (const block of blocks(hunk.lines)) {
      if (block.context) {
        const line = block.context
        rows.push(mode === 'split' ? { kind: 'pair', left: line, right: line } : { kind: 'line', line })
        continue
      }
      const { removed, added, marks } = block
      if (mode === 'split') {
        for (let j = 0; j < Math.max(removed.length, added.length); j++) {
          rows.push({ kind: 'pair', left: removed[j] ?? null, right: added[j] ?? null, leftMark: marks.get(removed[j]), rightMark: marks.get(added[j]) })
        }
      } else {
        for (const line of [...removed, ...added]) rows.push({ kind: 'line', line, mark: marks.get(line) })
      }
    }
  })
  rows.forEach((row, i) => (row.key ??= `r${i}`))
  return rows
}

export const anchorKey = (side, line) => `${side === 'old' ? 'old' : 'new'}:${line}`

/** Keys under which a row can carry annotations. */
export function rowAnchors(row) {
  if (row.kind === 'line') return [row.line.type !== '+' && anchorKey('old', row.line.oldNo), row.line.type !== '-' && anchorKey('new', row.line.newNo)].filter(Boolean)
  if (row.kind === 'pair') return [row.left && anchorKey('old', row.left.oldNo), row.right && anchorKey('new', row.right.newNo)].filter(Boolean)
  return []
}

/**
 * Sort a file's annotations into those next to a visible line and those about the file
 * as a whole (or about lines the diff does not show).
 */
export function placeAnnotations(rows, annotations) {
  const visible = new Set(rows.flatMap(rowAnchors))
  const byAnchor = new Map()
  const notes = []
  for (const annotation of annotations) {
    const key = anchorKey(annotation.side, annotation.line)
    if (!visible.has(key)) notes.push(annotation)
    else byAnchor.set(key, [...(byAnchor.get(key) ?? []), annotation])
  }
  return { byAnchor, notes }
}
