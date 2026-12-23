import { breakable } from '../ui.jsx'

/**
 * Renders the subset of GitHub Markdown that the PR comment uses. Everything
 * becomes React text nodes, so pasted input can never inject HTML.
 */
function inline(text) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|_\(\+\d+ more\)_)/g).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={i} className="font-semibold text-zinc-100">{inline(part.slice(2, -2))}</strong>
    if (part.startsWith('`') && part.endsWith('`')) return <code key={i} className="rounded-[3px] border border-line px-1 font-mono text-[0.88em] break-words text-zinc-200">{breakable(part.slice(1, -1))}</code>
    if (part.startsWith('_(') && part.endsWith(')_')) return <em key={i} className="text-zinc-500">{part.slice(1, -1)}</em>
    return part
  })
}

const cells = (row) => row.slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'))

function blocks(lines) {
  const out = []
  let i = 0
  const key = () => out.length
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i++
    } else if (line === '<details>') {
      const end = lines.indexOf('</details>', i)
      const summary = lines[i + 1].replace(/<\/?summary>/g, '')
      out.push(
        <details key={key()} className="rounded-md border border-line px-2.5 py-1.5">
          <summary className="text-zinc-300 select-none">{inline(summary)}</summary>
          <div className="mt-2 space-y-2">{blocks(lines.slice(i + 2, end))}</div>
        </details>,
      )
      i = end + 1
    } else if (line.startsWith('### ')) {
      out.push(<h4 key={key()} className="pt-1 text-[12.5px] font-semibold text-zinc-100">{inline(line.slice(4))}</h4>)
      i++
    } else if (line.startsWith('## ')) {
      out.push(<h3 key={key()} className="border-b border-line pb-1.5 text-[14px] font-semibold text-zinc-50">{inline(line.slice(3))}</h3>)
      i++
    } else if (line.startsWith('|')) {
      const rows = []
      while (lines[i]?.startsWith('|')) rows.push(lines[i++])
      const [head, , ...body] = rows
      out.push(
        <div key={key()} className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[11px] leading-4">
            <thead>
              <tr>
                {cells(head).map((c, j) => (
                  <th key={j} className="border border-line px-2 py-1 font-medium text-zinc-300">{inline(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((row, r) => (
                <tr key={r}>
                  {cells(row).map((c, j) => (
                    <td key={j} className="border border-line px-2 py-1 align-top text-zinc-400">{inline(c)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
    } else if (line.startsWith('- ')) {
      const items = []
      while (lines[i]?.startsWith('- ')) items.push(lines[i++].slice(2))
      out.push(
        <ul key={key()} className="space-y-1">
          {items.map((item, j) => {
            const task = item.match(/^\[( |x)\] (.*)$/)
            return (
              <li key={j} className="flex gap-2 text-zinc-400">
                {task ? <input type="checkbox" checked={task[1] === 'x'} readOnly disabled className="mt-[3px] size-3 shrink-0" /> : <span className="shrink-0 text-zinc-600">•</span>}
                <span className="min-w-0">{inline(task ? task[2] : item)}</span>
              </li>
            )
          })}
        </ul>,
      )
    } else if (line.startsWith('<sub>')) {
      out.push(<p key={key()} className="text-[10.5px] text-zinc-600">{inline(line.replace(/<\/?sub>/g, ''))}</p>)
      i++
    } else {
      out.push(<p key={key()} className="text-zinc-400">{inline(line)}</p>)
      i++
    }
  }
  return out
}

export default function Markdown({ source }) {
  return <div className="space-y-2.5 text-[11.5px] leading-[17px]">{blocks(source.split('\n'))}</div>
}
