import { CornerDownLeft, GitPullRequest, LoaderCircle, Search } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { looksLikeUrl, parsePullUrl, pullLabel } from '../../lib/github.js'
import { Button, cx, Kbd } from '../ui.jsx'

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

export function Logo() {
  return (
    <svg viewBox="0 0 32 32" className="size-[18px] shrink-0" aria-hidden="true">
      <circle cx="16" cy="16" r="14" fill="none" stroke="#52525b" strokeWidth="2.5" />
      <circle cx="16" cy="16" r="8" fill="none" stroke="#a1a1aa" strokeWidth="2.5" />
      <circle cx="16" cy="16" r="3.5" fill="#fb7185" />
    </svg>
  )
}

/** The URL field and command palette in one: paste a pull request, or type to find an action. */
export default function CommandBar({ commands, busy, onCancel, onOpenPull, onHome, inputRef, children }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const listId = useId()

  const pull = parsePullUrl(query)
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const badUrl = !pull && looksLikeUrl(query)
  const items = pull
    ? [{ id: 'pull', section: 'Pull request', label: `Analyze ${pullLabel(pull)}`, icon: GitPullRequest, run: () => onOpenPull(pull) }]
    : badUrl
      ? []
      : commands.filter((c) => words.every((w) => `${c.section} ${c.label} ${c.keywords ?? ''}`.toLowerCase().includes(w)))

  useEffect(() => setActive(0), [query])
  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [active, listId])

  const close = () => {
    setOpen(false)
    setQuery('')
    inputRef.current?.blur()
  }
  const choose = (item) => {
    if (!item) return
    close()
    item.run()
  }

  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') setActive((i) => (items.length ? (i + 1) % items.length : 0))
    else if (event.key === 'ArrowUp') setActive((i) => (items.length ? (i - 1 + items.length) % items.length : 0))
    else if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) choose(items[active])
    else if (event.key === 'Escape') close()
    else return
    event.preventDefault()
    event.stopPropagation()
    if (event.key.startsWith('Arrow')) setOpen(true)
  }

  return (
    <header className="relative z-30 flex h-12 shrink-0 items-center gap-2 border-b px-3">
      <h1 className="shrink-0 pr-1">
        <button type="button" onClick={onHome} aria-label="BlastRadius, go to the start screen" title="Start screen" className="flex cursor-pointer items-center gap-2 rounded-md">
          <Logo />
          <span className="hidden text-[13px] font-semibold tracking-[-0.01em] sm:block">BlastRadius</span>
        </button>
      </h1>

      <form
        className="relative mx-auto flex w-full max-w-[680px] min-w-0 items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (pull) choose(items[0])
        }}
      >
        <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border bg-raised px-2.5 focus-within:border-line-strong">
          {busy ? <LoaderCircle className="size-3.5 shrink-0 animate-spin text-zinc-400" /> : <Search className="size-3.5 shrink-0 text-zinc-500" />}
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setOpen(true)
            }}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={onKeyDown}
            placeholder={busy ?? 'Paste a GitHub pull request URL, or type a command'}
            aria-label="Pull request URL or command"
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-activedescendant={open && items.length ? `${listId}-${active}` : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck="false"
            className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-zinc-100 outline-none placeholder:text-zinc-500"
          />
          {busy ? (
            <button type="button" onClick={onCancel} className="shrink-0 text-[11.5px] text-zinc-400 hover:text-zinc-100">
              Cancel
            </button>
          ) : (
            <span className="hidden shrink-0 items-center gap-0.5 sm:flex">
              <Kbd>{isMac ? '⌘' : 'Ctrl'}</Kbd>
              <Kbd>K</Kbd>
            </span>
          )}
        </div>
        <Button type="submit" variant="primary" disabled={!pull || !!busy} className="!h-8 max-sm:disabled:hidden" title={pull ? undefined : 'Paste a pull request URL first'}>
          Analyze
        </Button>

        {open && (
          <div id={listId} role="listbox" aria-label="Commands" className="absolute top-10 right-0 left-0 max-h-[min(60vh,440px)] animate-rise overflow-auto rounded-lg border border-line-strong bg-canvas py-1 shadow-2xl shadow-black">
            {badUrl && <p className="px-3 py-2 text-[12px] text-rose-300">Not a pull request link. Expected https://github.com/owner/repo/pull/123</p>}
            {!badUrl && !items.length && <p className="px-3 py-2 text-[12px] text-zinc-500">No command matches.</p>}
            {items.map((item, i) => (
              <div key={item.id} role="presentation">
                {item.section !== items[i - 1]?.section && <p className="px-3 pt-2 pb-1 text-[11px] font-medium text-zinc-500">{item.section}</p>}
                <div
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => setActive(i)}
                  onClick={() => choose(item)}
                  className={cx('mx-1 flex h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[12.5px]', i === active ? 'bg-hover text-zinc-100' : 'text-zinc-300')}
                >
                  {item.icon && <item.icon className="size-3.5 shrink-0 text-zinc-500" />}
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.hint && <span className="shrink-0 text-[11px] text-zinc-500">{item.hint}</span>}
                  {i === active && <CornerDownLeft className="size-3 shrink-0 text-zinc-600" />}
                </div>
              </div>
            ))}
          </div>
        )}
      </form>

      <div className="flex shrink-0 items-center gap-0.5">{children}</div>
    </header>
  )
}
