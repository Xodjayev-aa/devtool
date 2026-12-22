import { useMemo } from 'react'
import { cx } from './ui.jsx'

const HIGHLIGHT_LIMIT = 4000

function lineClass(line, mode, inHunk) {
  if (mode === 'context') {
    return /^\s*(?:\/\/|#|--)\s*=+\s*(?:file|path)\s*:/i.test(line) ? 'bg-accent/8 text-indigo-300' : 'text-zinc-400'
  }
  if (line.startsWith('diff --git')) return 'bg-white/4 text-zinc-200 font-semibold'
  if (line.startsWith('@@')) return 'bg-violet-500/8 text-violet-300/90'
  if (!inHunk && /^(\+\+\+|---|index |new file|deleted file|rename |similarity )/.test(line)) return 'text-zinc-500'
  if (line.startsWith('+')) return 'bg-emerald-500/9 text-emerald-200/90'
  if (line.startsWith('-')) return 'bg-rose-500/10 text-rose-200/85'
  return 'text-zinc-400'
}

export default function CodeEditor({ value, onChange, mode, placeholder, ariaLabel, onDropFile }) {
  const lines = useMemo(() => value.split('\n'), [value])
  const rows = useMemo(() => {
    let inHunk = false
    return lines.slice(0, HIGHLIGHT_LIMIT).map((line) => {
      if (line.startsWith('diff --git')) inHunk = false
      const className = lineClass(line, mode, inHunk)
      if (line.startsWith('@@')) inHunk = true
      return { line, className }
    })
  }, [lines, mode])
  const gutter = `${Math.max(2, String(lines.length).length) + 2}ch`

  return (
    <div
      className="relative h-full min-h-0 overflow-auto bg-[#0a0b0c]"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        const file = e.dataTransfer.files?.[0]
        if (!file) return
        e.preventDefault()
        onDropFile?.(file)
      }}
    >
      <div className="relative min-h-full w-max min-w-full">
        <pre aria-hidden="true" className="editor-text pointer-events-none py-2 select-none">
          {rows.map((row, i) => (
            <div key={i} className={cx('flex h-[18px]', row.className)}>
              <span className="sticky left-0 shrink-0 bg-[#0a0b0c] pr-[1ch] text-right font-normal text-zinc-700" style={{ width: gutter }}>
                {i + 1}
              </span>
              <span className="pr-6 pl-2">{row.line || ' '}</span>
            </div>
          ))}
          {lines.length > HIGHLIGHT_LIMIT && <div className="h-[18px] pl-3 text-zinc-600">… highlighting stops at {HIGHLIGHT_LIMIT} lines; all {lines.length} are analyzed</div>}
        </pre>
        <textarea
          aria-label={ariaLabel}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          spellCheck="false"
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap="off"
          placeholder={placeholder}
          className={cx(
            'editor-text absolute inset-0 h-full w-full resize-none overflow-hidden border-0 bg-transparent py-2 pr-6 caret-white outline-none placeholder:text-zinc-600 focus-visible:outline-none',
            lines.length > HIGHLIGHT_LIMIT ? 'text-zinc-300' : 'text-transparent',
          )}
          style={{ paddingLeft: `calc(${gutter} + 0.5rem)` }}
        />
      </div>
    </div>
  )
}
