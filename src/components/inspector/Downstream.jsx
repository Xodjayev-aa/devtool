import { Server } from 'lucide-react'
import { NODE_TYPES } from '../../lib/nodeTypes.js'
import { Badge, Button, cx, EmptyState, Inline, SEVERITY_STYLES, SeverityDot } from '../ui.jsx'

export default function Downstream({ services, onOpenConsumer, onEditContext }) {
  if (!services.length) {
    return (
      <EmptyState icon={Server} title="No downstream consumers matched">
        A diff only holds the changed files. Add the files that call them to trace who breaks.
        <Button onClick={onEditContext} className="mx-auto mt-3 flex">
          Add repo context
        </Button>
      </EmptyState>
    )
  }
  return (
    <div>
      {services.map((service) => (
        <section key={service.name} className="border-b">
          <header className="flex h-8 items-center gap-2 border-b px-3">
            <SeverityDot severity={service.severity} />
            <h3 className="min-w-0 truncate font-mono text-[12px] text-zinc-200">{service.name}</h3>
            <span className="ml-auto">{service.broken ? <Badge tone="critical">{service.broken} broken</Badge> : <Badge tone="medium">review</Badge>}</span>
          </header>
          <ul>
            {service.consumers.map((consumer) => {
              const Icon = NODE_TYPES[consumer.kind].icon
              return (
                <li key={consumer.path} className="border-b last:border-b-0">
                  <button type="button" onClick={() => onOpenConsumer(consumer)} className="w-full px-3 py-2 text-left transition-colors hover:bg-hover">
                    <span className="flex items-center gap-1.5">
                      <Icon className={cx('size-3.5 shrink-0', SEVERITY_STYLES[consumer.severity].text)} />
                      <span className="min-w-0 truncate font-mono text-[11.5px] text-zinc-300">{consumer.path}</span>
                    </span>
                    <ul className="mt-1 space-y-0.5 pl-5">
                      {consumer.reasons.map((r, i) => (
                        <li key={i} className={cx('flex gap-2 text-[11.5px] leading-[17px]', r.broken ? 'text-zinc-300' : 'text-zinc-500')}>
                          <span className="w-8 shrink-0 font-mono text-[10.5px] text-zinc-600">L{r.line}</span>
                          <span className="min-w-0">
                            <Inline text={r.text} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
