import { describe, expect, it } from 'vitest'
import { parseDiff } from '../src/engine/diff.js'
import { diffFromFiles, fetchPull, looksLikeUrl, MAX_FILE_PAGES, parsePullUrl } from '../src/lib/github.js'

const REF = { owner: 'acme', repo: 'api', number: 7 }
const DIFF = 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-one\n+two\n'
const PULL = { title: 'Rename', user: { login: 'dev' }, state: 'open', html_url: 'https://github.com/acme/api/pull/7', changed_files: 1 }

const reply = (body, { status = 200, headers = {} } = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '41', ...headers } })

/** A fetch that answers from `routes(url, accept)` and remembers what was asked. */
function fake(routes) {
  const calls = []
  const fetchImpl = async (url, { headers }) => {
    calls.push({ url, accept: headers.Accept })
    return routes(url, headers.Accept, calls.length)
  }
  return { calls, fetchImpl }
}

const tooLarge = () => reply({ message: 'Sorry, the diff exceeded the maximum number of files (300).', errors: [{ code: 'too_large' }] }, { status: 406 })
const patch = (i) => ({ filename: `src/f${i}.js`, status: 'modified', changes: 2, patch: '@@ -1 +1 @@\n-a\n+b' })
const pages = (total) => (url, accept) => {
  if (url.includes('/files')) {
    const page = Number(new URL(url).searchParams.get('page'))
    const from = (page - 1) * 100
    return reply(Array.from({ length: Math.max(0, Math.min(100, total - from)) }, (_, i) => patch(from + i)))
  }
  return accept.includes('diff') ? tooLarge() : reply({ ...PULL, changed_files: total })
}

describe('parsePullUrl', () => {
  it.each([
    'https://github.com/acme/api/pull/7',
    'http://www.github.com/acme/api/pull/7/files',
    'github.com/acme/api/pull/7#discussion_r1',
    '  https://github.com/acme/api/pull/7?diff=split  ',
    'https://github.com/acme/api/pull/7.diff',
    'https://github.com/acme/api.git/pull/7',
    'acme/api#7',
  ])('reads %s', (input) => expect(parsePullUrl(input)).toEqual(REF))

  it.each([
    'https://github.com/acme/api/issues/7',
    'https://github.com/acme/api',
    'https://gitlab.com/acme/api/pull/7',
    'https://github.com.evil.example/acme/api/pull/7',
    'https://github.com/../api/pull/7',
    'acme/..#7',
    'open the diff',
    '',
  ])('rejects %j', (input) => expect(parsePullUrl(input)).toBeNull())

  it('tells a link apart from a command search', () => {
    expect(looksLikeUrl('https://example.com')).toBe(true)
    expect(looksLikeUrl('github.com/acme')).toBe(true)
    expect(looksLikeUrl('show diff')).toBe(false)
  })
})

describe('diffFromFiles', () => {
  it('rebuilds a diff the parser reads back with the same paths and statuses', () => {
    const { diff, missing } = diffFromFiles([
      { filename: 'new.js', status: 'added', changes: 1, patch: '@@ -0,0 +1 @@\n+export const a = 1' },
      { filename: 'gone.js', status: 'removed', changes: 1, patch: '@@ -1 +0,0 @@\n-export const b = 2' },
      { filename: 'to.js', previous_filename: 'from.js', status: 'renamed', changes: 0 },
      { filename: 'huge.js', status: 'modified', changes: 90000 },
    ])
    const { files, skipped } = parseDiff(diff)
    expect(files.map((f) => [f.path, f.status])).toEqual([
      ['new.js', 'added'],
      ['gone.js', 'deleted'],
      ['to.js', 'renamed'],
    ])
    expect(files[2].oldPath).toBe('from.js')
    expect(missing).toEqual(['huge.js'])
    expect(skipped.map((f) => f.path)).toEqual(['huge.js'])
  })

  it('returns an empty string for no files', () => expect(diffFromFiles([])).toEqual({ diff: '', missing: [] }))
})

describe('fetchPull', () => {
  it('returns the diff, the facts about the PR and the remaining quota', async () => {
    const { calls, fetchImpl } = fake((url, accept) => (accept.includes('diff') ? reply(DIFF) : reply(PULL)))
    const got = await fetchPull(REF, { fetchImpl })
    expect(got.diff).toBe(DIFF)
    expect(got.meta).toMatchObject({ title: 'Rename', author: 'dev', state: 'open', number: 7 })
    expect(got.rate).toMatchObject({ limit: 60, remaining: 41 })
    expect(got.partial).toBeNull()
    expect(calls.map((c) => c.url)).toEqual(Array(2).fill('https://api.github.com/repos/acme/api/pulls/7'))
    expect(calls.map((c) => c.accept)).toEqual(['application/vnd.github+json', 'application/vnd.github.diff'])
  })

  it('pages through the file list when the diff is too large', async () => {
    const { calls, fetchImpl } = fake(pages(250))
    const got = await fetchPull(REF, { fetchImpl })
    expect(got.partial).toMatchObject({ loaded: 250, total: 250, missing: [] })
    expect(calls.filter((c) => c.url.includes('/files'))).toHaveLength(3)
    expect(parseDiff(got.diff).files).toHaveLength(250)
  })

  it('stops at the page limit and says how much it read', async () => {
    const { calls, fetchImpl } = fake(pages(3193))
    const got = await fetchPull(REF, { fetchImpl })
    expect(calls.filter((c) => c.url.includes('/files'))).toHaveLength(MAX_FILE_PAGES)
    expect(got.partial).toMatchObject({ loaded: MAX_FILE_PAGES * 100, total: 3193 })
  })

  it('keeps what arrived if the quota runs out between pages', async () => {
    const paged = pages(500)
    const { fetchImpl } = fake((url, accept) => (url.includes('page=3') ? reply({ message: 'API rate limit exceeded' }, { status: 403, headers: { 'x-ratelimit-remaining': '0' } }) : paged(url, accept)))
    const got = await fetchPull(REF, { fetchImpl })
    expect(got.partial).toMatchObject({ loaded: 200, total: 500 })
  })

  it.each([
    ['not-found', () => reply({ message: 'Not Found' }, { status: 404 }), /private repositories/],
    ['rate-limit', () => reply({ message: 'API rate limit exceeded' }, { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1798000000' } }), /60 requests per hour.*Try again at /],
    ['rate-limit', () => reply({ message: 'You have exceeded a secondary rate limit' }, { status: 429, headers: { 'retry-after': '30' } }), /in 30 s/],
    ['http', () => reply({ message: 'Server Error' }, { status: 500 }), /500: Server Error/],
  ])('reports %s', async (kind, respond, message) => {
    const { fetchImpl } = fake(respond)
    const error = await fetchPull(REF, { fetchImpl }).catch((e) => e)
    expect(error.kind).toBe(kind)
    expect(error.message).toMatch(message)
  })

  it('explains a network failure but lets a cancellation through', async () => {
    const offline = await fetchPull(REF, { fetchImpl: async () => Promise.reject(new TypeError('Failed to fetch')) }).catch((e) => e)
    expect(offline.kind).toBe('network')
    const aborted = await fetchPull(REF, { fetchImpl: async () => Promise.reject(new DOMException('stop', 'AbortError')) }).catch((e) => e)
    expect(aborted.name).toBe('AbortError')
  })

  it('refuses a PR with nothing in it', async () => {
    const { fetchImpl } = fake((url, accept) => (accept.includes('diff') ? reply('') : reply(PULL)))
    await expect(fetchPull(REF, { fetchImpl })).rejects.toMatchObject({ kind: 'empty' })
  })
})
