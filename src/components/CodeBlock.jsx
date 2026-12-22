import { highlight } from '../lib/highlight.jsx'
import { CopyButton, cx } from './ui.jsx'

export default function CodeBlock({ code, language = 'ts', title, actions, className, maxHeight = 'max-h-72' }) {
  return (
    <div className={cx('group overflow-hidden rounded-lg border border-line bg-[#0a0b0c]', className)}>
      {title && (
        <div className="flex items-center gap-2 border-b border-line px-2.5 py-1">
          <span className="min-w-0 truncate font-mono text-[10.5px] text-zinc-500" title={title}>
            {title}
          </span>
          <div className="ml-auto flex items-center gap-0.5">
            {actions}
            <CopyButton text={code} />
          </div>
        </div>
      )}
      <div className="relative">
        <pre className={cx('overflow-auto p-2.5 font-mono text-[11px] leading-[17px] text-zinc-300', maxHeight)}>
          <code>{highlight(code, language)}</code>
        </pre>
        {!title && <CopyButton text={code} label="" className="absolute top-1 right-1 bg-[#0a0b0c] opacity-0 group-hover:opacity-100 focus-visible:opacity-100" />}
      </div>
    </div>
  )
}
