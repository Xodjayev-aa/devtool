import { useMemo } from 'react'
import { tokenLines } from '../../lib/highlight.js'
import { CopyButton, cx } from '../ui.jsx'
import Tokens from './Tokens.jsx'

export default function CodeBlock({ code, language = 'typescript', title, actions, className, maxHeight = 'max-h-72' }) {
  const lines = useMemo(() => tokenLines(code, language), [code, language])
  return (
    <div className={cx('group overflow-hidden rounded-md border', className)}>
      {title && (
        <div className="flex h-8 items-center gap-2 border-b pr-1 pl-2.5">
          <span className="min-w-0 truncate font-mono text-[11px] text-zinc-400" title={title}>
            {title}
          </span>
          <div className="ml-auto flex items-center gap-0.5">
            {actions}
            <CopyButton text={code} />
          </div>
        </div>
      )}
      <div className="relative">
        <pre className={cx('overflow-auto p-2.5 font-mono text-[11.5px] leading-[18px] text-zinc-300', maxHeight)} tabIndex={0}>
          <code>
            {lines.map((tokens, i) => (
              <span key={i}>
                <Tokens tokens={tokens} text="" />
                {i < lines.length - 1 && '\n'}
              </span>
            ))}
          </code>
        </pre>
        {!title && <CopyButton text={code} label="" className="absolute top-1 right-1 bg-canvas opacity-0 group-hover:opacity-100 focus-visible:opacity-100" />}
      </div>
    </div>
  )
}
