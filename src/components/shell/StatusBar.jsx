import { ShieldCheck } from 'lucide-react'

export default function StatusBar({ source, run, rate, onShortcuts }) {
  const stats = run?.result.stats
  return (
    <footer className="flex h-6 shrink-0 items-center gap-3 overflow-hidden border-t px-3 text-[11px] whitespace-nowrap text-zinc-500">
      {source ? (
        source.href ? (
          <a href={source.href} target="_blank" rel="noreferrer" className="max-w-[45%] min-w-0 truncate text-zinc-400 hover:text-zinc-100" data-testid="source-label">
            {source.label}
          </a>
        ) : (
          <span className="max-w-[45%] min-w-0 truncate text-zinc-400" data-testid="source-label">
            {source.label}
          </span>
        )
      ) : (
        <span>No input</span>
      )}
      {stats && (
        <span className="hidden min-w-0 truncate tabular-nums sm:inline">
          {stats.files} file{stats.files === 1 ? '' : 's'} <span className="text-emerald-500">+{stats.additions}</span> <span className="text-rose-500">−{stats.deletions}</span>
          {stats.generated > 0 && ` · ${stats.generated} generated skipped`}
          {stats.contextFiles > 0 && ` · ${stats.contextFiles} context`} · analyzed in {Math.max(1, Math.round(run.result.durationMs))} ms
        </span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-3">
        {rate?.remaining != null && (
          <span className="hidden tabular-nums md:inline" title="Requests left this hour on GitHub's API">
            GitHub API {rate.remaining}/{rate.limit}
          </span>
        )}
        <button type="button" onClick={onShortcuts} className="hidden hover:text-zinc-200 md:inline">
          Shortcuts ?
        </button>
        <span className="flex items-center gap-1" title="Analysis runs in this tab. Code is sent to an AI provider only when you click Generate AI fix.">
          <ShieldCheck className="size-3 text-emerald-500" />
          Local analysis
        </span>
      </span>
    </footer>
  )
}
