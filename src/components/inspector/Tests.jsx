import { Download, FlaskConical } from 'lucide-react'
import { useState } from 'react'
import { downloadText } from '../../lib/clipboard.js'
import CodeBlock from '../code/CodeBlock.jsx'
import { EmptyState, Segmented } from '../ui.jsx'

export default function Tests({ tests }) {
  const [framework, setFramework] = useState('vitest')
  const suite = tests[framework]
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b px-3">
        <Segmented label="Test framework" value={framework} onChange={setFramework} items={[{ id: 'vitest', label: 'Vitest' }, { id: 'playwright', label: 'Playwright' }]} />
        <span className="ml-auto text-[11.5px] text-zinc-500">
          {suite.cases.length} test{suite.cases.length === 1 ? '' : 's'}
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {suite.code ? (
          <CodeBlock
            key={framework}
            code={suite.code}
            language="typescript"
            title={suite.path}
            maxHeight="max-h-none"
            actions={
              <button type="button" onClick={() => downloadText(suite.path.split('/').pop(), suite.code)} className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-zinc-400 hover:bg-hover hover:text-zinc-100">
                <Download className="size-3.5" /> Save
              </button>
            }
          />
        ) : (
          <EmptyState icon={FlaskConical} title={`No ${framework === 'vitest' ? 'Vitest' : 'Playwright'} tests for this input`}>
            Tests are generated from routes, exports, schema operations and broken consumers. None of those changed here.
          </EmptyState>
        )}
      </div>
    </div>
  )
}
