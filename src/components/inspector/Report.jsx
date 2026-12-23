import { Download } from 'lucide-react'
import { useState } from 'react'
import { downloadText } from '../../lib/clipboard.js'
import Markdown from '../code/Markdown.jsx'
import { Button, CopyButton, Segmented } from '../ui.jsx'

export default function Report({ comment }) {
  const [mode, setMode] = useState('preview')
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1.5 border-b px-3">
        <Segmented label="Comment view" value={mode} onChange={setMode} items={[{ id: 'preview', label: 'Preview' }, { id: 'markdown', label: 'Markdown' }]} />
        <Button variant="ghost" icon={Download} onClick={() => downloadText('blastradius-report.md', comment)} className="ml-auto" title="Download as Markdown" aria-label="Download report" />
        <CopyButton text={comment} label="Copy comment" variant="primary" />
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {mode === 'preview' ? (
          <Markdown source={comment} />
        ) : (
          <pre className="font-mono text-[11.5px] leading-[18px] break-words whitespace-pre-wrap text-zinc-300" data-testid="pr-markdown">
            {comment}
          </pre>
        )}
      </div>
    </div>
  )
}
