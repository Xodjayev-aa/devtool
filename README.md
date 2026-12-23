# BlastRadius

Point it at a pull request and see what it will break before you merge.

It is a static web app: no BlastRadius server, no account. The analysis runs in a Web Worker in your browser.

## Open a change

- **A GitHub pull request:** paste its URL (or `owner/repo#123`) into the bar at the top. Public repositories only. `?pr=owner/repo/123` links straight to one.
- **A diff:** drop a `.diff` or `.patch` file anywhere on the window, or paste the output of `git diff main...HEAD`. A bare JS/TS, SQL, Prisma or Python snippet works too.
- **A sample:** a breaking auth change or a database schema migration. The first one is loaded when you arrive.

To find broken callers, add the files that use the changed code under **Repo context**, each starting with a marker line, or drop them together with the diff:

```text
// === file: apps/web/src/api.ts ===
export const getUser = (id) => fetch(`/api/users/${id}`)
```

A pull request link brings only the diff, so add context if you want callers checked.

## What you get

- **Explorer:** changed files, changed symbols, import chains and affected callers.
- **Canvas:** an impact graph of files, endpoints, tables, packages and consumers that you can pan, zoom and rearrange.
- **Diff:** split or unified, syntax highlighted, with each finding pinned to its line.
- **Impact:** a 0–100 risk score with every point itemised, and findings filtered by severity. They cover removed or changed endpoints, fields, exports, signatures and React props; lost auth or ownership checks; unsafe migrations; renamed env vars; major dependency upgrades; committed secrets and common security mistakes.
- **Fix:** a checklist with code and SQL snippets.
- **Tests:** Vitest and Playwright suites aimed at the contracts the diff changes.
- **Report:** a pull request comment in Markdown, ready to copy or download.

Press `?` for keyboard shortcuts, or `Ctrl/⌘ K` for the command bar.

## AI fixes (optional)

Everything above works without a model. Add your own Anthropic or OpenAI API key to get **Generate AI fix** on each finding, next to the rule-based one.

- Nothing is sent until you click it.
- A request holds the finding, its diff hunk (up to 160 lines), a few lines around up to six broken callers, and the rule-based suggestion.
- It goes from your browser straight to the provider, billed to your key.
- The key is kept for the tab, or on the device if you ask. Either way it sits in browser storage.

Read an answer before applying it: the model sees only part of your code.

## What leaves your browser

| When | Goes to | What |
| --- | --- | --- |
| You open a pull request URL | `api.github.com` | A request for that public pull request |
| You click **Generate AI fix** | `api.anthropic.com` or `api.openai.com` | Your key and the excerpt described above |
| You click **Load models** | The same | Your key |

Pasted and uploaded code is analyzed locally. The production build sets a Content-Security-Policy that limits connections to its own origin and those three hosts.

GitHub allows 60 anonymous requests an hour per IP address. A pull request usually takes two. One too big for GitHub's diff endpoint is rebuilt from its per-file patches, up to 1,000 files, and the app says what was left out.

## Limits

Treat the report as a second reviewer, not as proof.

- It reads the text of the diff with pattern-based rules. It does not type-check or build your project, so it can miss things and raise false alarms.
- It only knows about callers you give it.
- It understands JavaScript and TypeScript (including Express, Fastify, Hono, Nest and Next.js routes), Python (Flask and FastAPI routes), SQL, Prisma, `package.json` and env files. Lockfiles and generated code are skipped.
- Known gaps: changed return types, removed middleware other than auth (a rate limiter, say) and response fields in Python handlers are not reported. A score of 0 means no rule matched, not that the change is safe.
- Generated tests guess at project conventions, such as where the app and database client are exported. Expect to adjust them.
- Suggested snippets are starting points, especially SQL.

## Run it

Needs Node 22.12 or newer.

```sh
npm install
npm run dev      # http://localhost:5173
npm test
npm run build    # static site in dist/, can be hosted anywhere
```

```text
src/engine/       diff parsing, detectors, impact graph, scoring, outputs (runs in a worker)
src/lib/          GitHub fetch, AI requests, diff model, graph layout, highlighting
src/components/   shell, explorer, canvas, diff, inspector
src/samples/      the two sample diffs and their repo context
tests/            engine, GitHub, diff model and AI request tests
```

MIT licensed. See [LICENSE](LICENSE).
