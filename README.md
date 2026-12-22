# BlastRadius

Paste a diff, optionally add the files that consume the changed code, and see what it will break before you merge.

It runs entirely in the browser. There is no server and no model call, so your code never leaves the tab.

## What you get

- **Findings:** removed or changed endpoints, request and response fields, exports, class methods, signatures and React props; lost auth or ownership checks; destructive or unsafe migrations and removed enum values; renamed env vars; major dependency upgrades; committed secrets and common security mistakes.
- **A 0–100 risk score** with every point itemised.
- **An impact graph** of changed files, endpoints, tables and downstream consumers. Click a node to see why it breaks and how to fix it.
- **A fix checklist** with code and SQL snippets.
- **Vitest and Playwright tests** aimed at the contracts the diff changes.
- **A pull request comment** in Markdown, ready to copy.

## Run it

Needs Node 22.12 or newer.

```sh
npm install
npm run dev      # http://localhost:5173
npm test
npm run build    # static site in dist/, can be hosted anywhere
```

## Use it

Load one of the two presets (a breaking auth change, or a database schema migration), or paste your own:

1. **Diff / code:** the output of `git diff main...HEAD`. A bare JS/TS, SQL, Prisma or Python snippet works too.
2. **Repo context** (optional): files that call the changed code, each starting with a marker line:

   ```text
   // === file: apps/web/src/api.ts ===
   export const getUser = (id) => fetch(`/api/users/${id}`)
   ```

3. Press **Run Blast Analysis** (Ctrl/⌘ + Enter).

## What it understands

JavaScript and TypeScript (Express, Fastify and Hono style routes, Next.js route handlers), SQL migrations, Prisma schemas, `package.json`, env files, and Python (Flask and FastAPI routes). Lockfiles and generated code are skipped, and the summary says how many.

## Limits

Treat the report as a second reviewer, not as proof.

- It reads the text of the diff with pattern-based heuristics. It does not type-check or build your project, so it can miss things and raise false alarms.
- It only knows about consumers you include under **Repo context**.
- Known gaps: changed return types, removed middleware other than auth (a rate limiter, say), and response fields in Python handlers are not reported. A score of 0 means no rule matched, not that the change is safe.
- Generated tests guess at project conventions (for example, where the database client and the app are exported). Expect to adjust imports, selectors and fixtures.
- Suggested snippets are starting points. Read them before applying them, especially SQL.

## Layout

```text
src/engine/       analysis: diff parsing, symbol extraction, detectors, impact, scoring, outputs
src/components/   React UI
src/samples/      the two preset diffs and their repo context
tests/            engine tests
```

MIT licensed. See [LICENSE](LICENSE).
