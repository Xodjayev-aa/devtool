// Public pull requests, read straight from api.github.com in the browser. No server, no token.
const API = 'https://api.github.com'
const PAGE_SIZE = 100
/** Each page costs one of the 60 anonymous requests per hour. */
export const MAX_FILE_PAGES = 10
export const ANONYMOUS_LIMIT = 60

const SEGMENT = String.raw`(?!\.{1,2}(?:[/#]|$))[A-Za-z0-9_.-]+`
const URL_FORM = new RegExp(String.raw`^(?:https?://)?(?:www\.)?github\.com/(${SEGMENT})/(${SEGMENT})/pull/(\d+)(?:\.(?:diff|patch))?(?:[/?#].*)?$`, 'i')
const SHORT_FORM = new RegExp(String.raw`^(${SEGMENT})/(${SEGMENT})#(\d+)$`)

/** `https://github.com/o/r/pull/1`, `github.com/o/r/pull/1/files`, `o/r#1` → { owner, repo, number }. */
export function parsePullUrl(input) {
  const text = String(input ?? '').trim()
  const match = text.match(URL_FORM) ?? text.match(SHORT_FORM)
  if (!match) return null
  const [, owner, repo, number] = match
  return { owner, repo: repo.replace(/\.git$/i, ''), number: Number(number) }
}

/** Something that was clearly meant to be a link, so a command search would be the wrong answer. */
export const looksLikeUrl = (input) => /^\s*(https?:\/\/|www\.|github\.com\b)/i.test(input)

export const pullLabel = ({ owner, repo, number }) => `${owner}/${repo}#${number}`

export class GitHubError extends Error {
  constructor(kind, message, extra = {}) {
    super(message)
    this.name = 'GitHubError'
    this.kind = kind
    Object.assign(this, extra)
  }
}

function rateOf(response) {
  const read = (name) => {
    const value = response.headers.get(name)
    return value === null ? null : Number(value)
  }
  return { limit: read('x-ratelimit-limit'), remaining: read('x-ratelimit-remaining'), reset: read('x-ratelimit-reset') }
}

const clock = (epochSeconds) => new Date(epochSeconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

async function request(path, { accept, signal, fetchImpl }) {
  let response
  try {
    response = await fetchImpl(`${API}${path}`, { headers: { Accept: accept }, signal })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new GitHubError('network', 'Could not reach api.github.com. Check your connection, or a browser extension that blocks it.')
  }
  if (response.ok) return response

  const body = await response.json().catch(() => ({}))
  const rate = rateOf(response)
  const retryAfter = Number(response.headers.get('retry-after')) || null
  if (response.status === 429 || (response.status === 403 && (rate.remaining === 0 || retryAfter || /rate limit/i.test(body.message ?? '')))) {
    const when = retryAfter ? `in ${retryAfter} s` : rate.reset ? `at ${clock(rate.reset)}` : 'later'
    throw new GitHubError('rate-limit', `GitHub's anonymous rate limit (${rate.limit ?? ANONYMOUS_LIMIT} requests per hour, per IP) is used up. Try again ${when}, or download the .diff and drop it here.`, { rate })
  }
  if (response.status === 404) throw new GitHubError('not-found', 'Pull request not found. Check the URL; private repositories cannot be read without signing in, so drop their .diff here instead.', { rate })
  const tooLarge = (response.status === 406 || response.status === 422) && (body.errors?.some((e) => e.code === 'too_large') || /too (large|long)|exceeded/i.test(body.message ?? ''))
  if (tooLarge) throw new GitHubError('too-large', body.message, { rate })
  throw new GitHubError('http', `GitHub answered ${response.status}${body.message ? `: ${body.message}` : ''}`, { rate })
}

/** Rebuild a unified diff from the "list pull request files" payload. */
export function diffFromFiles(files) {
  const out = []
  const missing = []
  for (const file of files) {
    const from = file.previous_filename ?? file.filename
    out.push(`diff --git a/${from} b/${file.filename}`)
    if (file.status === 'added') out.push('new file mode 100644')
    if (file.status === 'removed') out.push('deleted file mode 100644')
    if (file.status === 'renamed') out.push(`rename from ${from}`, `rename to ${file.filename}`)
    if (file.patch) {
      out.push(`--- ${file.status === 'added' ? '/dev/null' : `a/${from}`}`, `+++ ${file.status === 'removed' ? '/dev/null' : `b/${file.filename}`}`, file.patch)
    } else if (file.changes !== 0 || file.status === 'modified') {
      missing.push(file.filename)
    }
  }
  return { diff: out.length ? `${out.join('\n')}\n` : '', missing }
}

/**
 * Fetch a pull request's diff and a few facts about it. PRs beyond the diff endpoint's
 * limits (300 files) are rebuilt from the per-file patches, a page at a time.
 */
export async function fetchPull(ref, { signal, onProgress = () => {}, fetchImpl = (...args) => fetch(...args) } = {}) {
  const base = `/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/pulls/${ref.number}`
  const options = { signal, fetchImpl }

  onProgress('Reading the pull request…')
  const info = await request(base, { ...options, accept: 'application/vnd.github+json' })
  const pull = await info.json()
  const meta = {
    ...ref,
    title: pull.title ?? '',
    author: pull.user?.login ?? '',
    state: pull.merged ? 'merged' : pull.state,
    draft: !!pull.draft,
    url: pull.html_url ?? `https://github.com/${ref.owner}/${ref.repo}/pull/${ref.number}`,
    base: pull.base?.ref,
    head: pull.head?.ref,
    changedFiles: pull.changed_files,
  }

  let diff
  let rate
  let partial = null
  onProgress('Downloading the diff…')
  try {
    const response = await request(base, { ...options, accept: 'application/vnd.github.diff' })
    rate = rateOf(response)
    diff = await response.text()
  } catch (error) {
    if (error.kind !== 'too-large') throw error
    const files = []
    const total = meta.changedFiles ?? 0
    for (let page = 1; page <= MAX_FILE_PAGES; page++) {
      onProgress(`Large pull request: reading files ${files.length + 1}–${Math.min(total || page * PAGE_SIZE, page * PAGE_SIZE)} of ${total || '?'}…`)
      let response
      try {
        response = await request(`${base}/files?per_page=${PAGE_SIZE}&page=${page}`, { ...options, accept: 'application/vnd.github+json' })
      } catch (pageError) {
        // Keep what already arrived: a partial analysis beats none, as long as it says so.
        if (pageError.kind === 'rate-limit' && files.length) break
        throw pageError
      }
      rate = rateOf(response)
      const batch = await response.json()
      files.push(...batch)
      if (batch.length < PAGE_SIZE) break
    }
    const rebuilt = diffFromFiles(files)
    diff = rebuilt.diff
    partial = { loaded: files.length, total: Math.max(total, files.length), missing: rebuilt.missing }
  }

  if (!diff.trim()) throw new GitHubError('empty', 'This pull request has no file changes to analyze.')
  return { diff, meta, rate, partial }
}
