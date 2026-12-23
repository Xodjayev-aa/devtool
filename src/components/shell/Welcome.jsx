import { ArrowRight, ClipboardPaste, GitPullRequest, History, Upload } from 'lucide-react'
import { PRESETS } from '../../lib/presets.js'
import { isMac, Logo } from './CommandBar.jsx'
import { Kbd, SectionLabel } from '../ui.jsx'

function Action({ icon: Icon, title, detail, onClick, children }) {
  return (
    <button type="button" onClick={onClick} className="group flex w-full items-center gap-3 border-b px-3 py-2.5 text-left last:border-b-0 hover:bg-raised">
      <Icon className="size-4 shrink-0 text-zinc-500 group-hover:text-zinc-200" />
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] text-zinc-200">{title}</span>
        <span className="block truncate text-[12px] text-zinc-500">{detail}</span>
      </span>
      {children ?? <ArrowRight className="size-3.5 shrink-0 text-zinc-600 group-hover:text-zinc-300" />}
    </button>
  )
}

export default function Welcome({ onFocusCommand, onUpload, onPaste, onSample, recent, onRecent }) {
  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto flex min-h-full max-w-[520px] flex-col justify-center gap-5 px-5 py-8">
        <header>
          <Logo />
          <h2 className="mt-3 text-[20px] leading-7 font-semibold tracking-[-0.02em]">See what a pull request breaks</h2>
          <p className="mt-1 text-[13px] leading-5 text-zinc-500">Breaking API, schema, auth and config changes, the code that depends on them, and how to fix it. Analysis runs in this tab: your code is not uploaded unless you ask an AI model for a fix.</p>
        </header>

        <div className="overflow-hidden rounded-lg border">
          <Action icon={GitPullRequest} title="Paste a GitHub pull request URL" detail="Any public repository" onClick={onFocusCommand}>
            <span className="flex shrink-0 gap-0.5">
              <Kbd>{isMac ? '⌘' : 'Ctrl'}</Kbd>
              <Kbd>K</Kbd>
            </span>
          </Action>
          <Action icon={Upload} title="Open a .diff or .patch file" detail="Or drop it anywhere on this window" onClick={onUpload} />
          <Action icon={ClipboardPaste} title="Paste a diff or code" detail="Output of git diff, or a single file" onClick={onPaste} />
        </div>

        <section>
          <SectionLabel className="mb-1.5">Samples</SectionLabel>
          <div className="overflow-hidden rounded-lg border">
            {PRESETS.map((preset) => (
              <button key={preset.id} type="button" data-sample={preset.id} onClick={() => onSample(preset.id)} className="flex w-full items-center gap-3 border-b px-3 py-2 text-left last:border-b-0 hover:bg-raised">
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] text-zinc-200">{preset.short}</span>
                  <span className="block truncate text-[12px] text-zinc-500">{preset.description}</span>
                </span>
                <ArrowRight className="size-3.5 shrink-0 text-zinc-600" />
              </button>
            ))}
          </div>
        </section>

        {recent.length > 0 && (
          <section>
            <SectionLabel className="mb-1.5">Recent pull requests</SectionLabel>
            <div className="overflow-hidden rounded-lg border">
              {recent.map((item) => (
                <button key={item.label} type="button" onClick={() => onRecent(item)} className="flex w-full items-center gap-2.5 border-b px-3 py-1.5 text-left last:border-b-0 hover:bg-raised">
                  <History className="size-3.5 shrink-0 text-zinc-600" />
                  <span className="shrink-0 font-mono text-[11.5px] text-zinc-400">{item.label}</span>
                  <span className="min-w-0 truncate text-[12px] text-zinc-500">{item.title}</span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
