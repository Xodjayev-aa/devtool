import { describe, expect, it } from 'vitest'
import { analyze } from '../src/engine/analyze.js'
import { brokenConsumers, rules } from './helpers.js'

/** A diff that replaces `before` with `after`; pass null for a file that is added or deleted. */
function change(path, before, after) {
  const lines = (text) => (text === null ? [] : text.trim().split('\n'))
  const old = lines(before)
  const next = lines(after)
  return [
    `diff --git a/${path} b/${path}`,
    ...(before === null ? ['new file mode 100644', '--- /dev/null'] : [`--- a/${path}`]),
    after === null ? '+++ /dev/null' : `+++ b/${path}`,
    `@@ -${old.length ? 1 : 0},${old.length} +${next.length ? 1 : 0},${next.length} @@`,
    ...old.map((l) => `-${l}`),
    ...next.map((l) => `+${l}`),
    '',
  ].join('\n')
}

const context = (files) => Object.entries(files).map(([path, text]) => `// === file: ${path} ===\n${text.trim()}`).join('\n')
const run = (diff, files = {}) => analyze(diff, context(files))
const titles = (result) => result.findings.map((f) => f.title)

describe('default parameters', () => {
  it.each([
    ['JavaScript', 'src/list.js', 'export function list() {}', 'export function list(limit = 50) {}'],
    ['TypeScript', 'src/list.ts', 'export function list() {}', 'export function list(limit: number = 50) {}'],
    ['Python', 'list.py', 'def items():\n    return []', 'def items(limit=50):\n    return []'],
  ])('are not required arguments in %s', (_, path, before, after) => {
    expect(rules(run(change(path, before, after)))).not.toContain('signature-required-param')
  })
})

describe('methods', () => {
  const service = (params) => `export class Invoices {\n  create(${params}) {\n    return 1\n  }\n}`

  it('flags callers that pass too few arguments through an instance', () => {
    const result = run(change('src/invoices.ts', service('id: string'), service('id: string, currency: string')), {
      'src/job.ts': `import { Invoices } from './invoices'\nconst invoices = new Invoices()\ninvoices.create('a')`,
    })
    expect(titles(result)).toContain('`Invoices.create` now requires `currency`')
    expect(brokenConsumers(result)).toEqual(['src/job.ts'])
  })

  it('ignores a same-named method on an unrelated object', () => {
    const result = run(change('src/invoices.ts', service('id: string'), service('id: string, currency: string')), {
      'src/job.ts': `import { Invoices } from './invoices'\nrepository.create('a')`,
    })
    expect(brokenConsumers(result)).toEqual([])
  })

  it('reports a removed method of an exported object', () => {
    const api = (body) => `export const api = {\n  one() {\n    return 1\n  },\n${body}}`
    const result = run(change('src/api.ts', api('  two() {\n    return 2\n  },\n'), api('')), {
      'src/page.ts': `import { api } from './api'\napi.two()`,
    })
    expect(rules(result)).toContain('method-removed')
    expect(brokenConsumers(result)).toEqual(['src/page.ts'])
  })

  it('follows Python instances', () => {
    const mailer = (params) => `class Mailer:\n    def send(self, ${params}):\n        pass`
    const result = run(change('notify/mailer.py', mailer('to'), mailer('to, template')), {
      'jobs/hello.py': 'from notify.mailer import Mailer\nmailer = Mailer()\nmailer.send("a@b.c")',
    })
    expect(brokenConsumers(result)).toEqual(['jobs/hello.py'])
  })

  it('leaves private methods alone', () => {
    const owner = (name) => `export class A {\n  private ${name}() {\n    return 1\n  }\n}`
    expect(rules(run(change('src/a.ts', owner('one'), owner('two'))))).not.toContain('method-removed')
  })
})

describe('quoted code', () => {
  it('is not read as a declaration', () => {
    const generator = (body) => `export const render = (name) => ${body}`
    const result = run(change('src/gen.js', generator('`export function ${name}() {}`'), generator("['export class Legacy', name].join()")))
    expect(result.findings.filter((f) => f.breaking)).toEqual([])
  })

  it('does not hide the declaration that follows an apostrophe or a finished string', () => {
    const file = (body) => `const a = "don't"; ${body}`
    const result = run(change('src/a.js', file('export function gone() {}'), file('')))
    expect(rules(result)).toContain('export-removed')
  })
})

describe('response payloads', () => {
  it('follows a payload stored in React state', () => {
    const route = (field) => `app.get('/api/me', (req, res) => res.json({ id: 1, ${field}: 'a' }))`
    const result = run(change('server.js', route('user_name'), route('username')), {
      'web/Me.jsx': `import { useEffect, useState } from 'react'\nexport function Me() {\n  const [me, setMe] = useState(null)\n  useEffect(() => {\n    fetch('/api/me').then((r) => r.json()).then(setMe)\n  }, [])\n  return <p>{me?.user_name}</p>\n}`,
    })
    expect(brokenConsumers(result)).toEqual(['web/Me.jsx'])
  })

  it('reads the object a Fastify handler returns', () => {
    const route = (field) => `fastify.get('/api/me', async (request) => {\n  const names = [1].map((n) => {\n    return { inner: n }\n  })\n  return { ${field}: names }\n})`
    const result = run(change('server.ts', route('fullName'), route('displayName')), {
      'web/me.ts': `const me = await fetch('/api/me').then((r) => r.json())\nshow(me.fullName)`,
    })
    expect(titles(result)).toContain('`GET /api/me` response no longer includes `fullName`')
    expect(titles(result).join()).not.toContain('inner')
  })

  const handler = (body) => `app.get('/api/me', (req, res) => {\n${body}\n  res.json(payload)\n})`

  it('reads a payload that is built before it is sent', () => {
    const result = run(change('server.js', handler('  const payload = { id: 1, plan: 2 }'), handler('  const payload = { id: 1, tier: 2 }')))
    expect(titles(result)).toContain('`GET /api/me` response no longer includes `plan`')
  })

  it('does not guess when keys are added to the payload afterwards', () => {
    const result = run(change('server.js', handler('  const payload = { id: 1, plan: 2 }'), handler('  const payload = { id: 1 }\n  payload.plan = 2')))
    expect(rules(result)).not.toContain('response-field-removed')
  })

  it('matches a client call to a router mounted under /api', () => {
    const route = (path) => `router.get('${path}', (req, res) => res.json([]))`
    const result = run(change('routes/users.js', route('/users'), route('/members')), { 'web/users.js': `fetch('/api/users')` })
    expect(brokenConsumers(result)).toEqual(['web/users.js'])
  })
})

describe('React props', () => {
  const button = (props, shown) => `export function Button({ ${props} }) {\n  return <button>{${shown}}</button>\n}`
  const app = { 'src/App.tsx': `import { Button } from './Button'\nexport const App = () => <Button onClick={() => go()} label="Save" />` }

  it('flags a usage that still passes a removed prop', () => {
    const result = run(change('src/Button.tsx', button('label', 'label'), button('title', 'title')), app)
    expect(titles(result)).toContain('`<Button>` prop `label` replaced by `title`')
    expect(brokenConsumers(result)).toEqual(['src/App.tsx'])
  })

  it('treats an added prop as harmless', () => {
    const result = run(change('src/Button.tsx', button('label', 'label'), button('label, icon', 'label')), app)
    expect(result.findings.filter((f) => f.breaking)).toEqual([])
  })

  it('ignores what a function stops reading from a type it does not own', () => {
    const action = (key) => `export class Page {\n  show({ ${key} }: HttpContext) {\n    return ${key}\n  }\n}`
    expect(run(change('app/page.ts', action('view'), action('inertia'))).findings.filter((f) => f.breaking)).toEqual([])
  })
})

describe('schema enums', () => {
  const schema = (values) => `enum Role {\n${values}\n}`

  it('flags a removed value and the code that writes it', () => {
    const result = run(change('prisma/schema.prisma', schema('  ADMIN\n  GUEST'), schema('  ADMIN')), {
      'src/invite.ts': `prisma.user.create({ data: { role: 'GUEST' } })`,
    })
    expect(titles(result)).toContain('Enum value `Role.GUEST` removed')
    expect(brokenConsumers(result)).toEqual(['src/invite.ts'])
  })

  it('accepts an added value', () => {
    const result = run(change('prisma/schema.prisma', schema('  ADMIN'), schema('  ADMIN\n  GUEST')))
    expect(rules(result)).not.toContain('schema-drop-enum-value')
  })
})

describe('security', () => {
  const added = (path, line) => run(change(path, null, line))

  it.each([
    ['a password with punctuation', 'src/a.js', 'const password = "SuperSecret123!"', 'hardcoded-secret'],
    ['a shell command from the request', 'src/a.js', 'exec(`convert ${req.body.file}`)', 'command-injection'],
    ['request input written into HTML', 'src/a.js', 'res.send(`<h1>${req.query.name}</h1>`)', 'reflected-xss'],
    ['a Python f-string query', 'a.py', `cursor.execute(f"SELECT * FROM users WHERE name = '{name}'")`, 'sql-injection'],
    ['an f-string query kept in a variable', 'a.py', `query = f"SELECT * FROM users WHERE id = {user_id}"`, 'sql-injection'],
  ])('flags %s', (_, path, line, rule) => {
    expect(rules(added(path, line))).toContain(rule)
  })

  it.each([
    ['a label about passwords', 'src/a.js', `const passwordHint = 'Use 8+ characters!'`],
    ['a password pattern', 'src/a.js', `const passwordRule = '^(?=.*\\\\d).{8,}$'`],
    ['a regular expression test', 'src/a.js', 'const match = pattern.exec(`${value}`)'],
    ['a bound Python query', 'a.py', 'cursor.execute("SELECT * FROM users WHERE id = %s", (user_id,))'],
    ['an f-string log message', 'a.py', 'log.info(f"Update the settings for {name}")'],
  ])('stays quiet about %s', (_, path, line) => {
    expect(added(path, line).findings.filter((f) => f.category === 'security')).toEqual([])
  })

  it('reports secrets in a committed .env without repeating them', () => {
    const result = added('.env', 'DATABASE_PASSWORD=pr0d-Sup3r-s3cret\nPORT=3000')
    expect(rules(result, 'critical')).toContain('secret-file-committed')
    expect(JSON.stringify([result.findings, result.comment, result.fixes])).not.toContain('pr0d-Sup3r-s3cret')
  })

  it('allows a committed .env.example', () => {
    expect(rules(added('.env.example', 'API_TOKEN=replace-with-your-token'))).not.toContain('secret-file-committed')
  })

  it.each([
    ['.env', 'ACCESS_TOKEN_TTL=604800'],
    ['.env', 'OAUTH_TOKEN_URL=https://auth.acme.io/oauth2/token'],
    ['.env', 'PRIVATE_KEY_PATH=/etc/ssl/private/app.pem'],
    ['src/a.js', "const accessTokenUrl = 'https://auth.acme.io/oauth2/token'"],
    ['src/a.js', "const resetPasswordPath = '/account/v2/reset-password'"],
    ['src/a.js', "const passwordInput = '#password-field'"],
  ])('does not mistake a setting in %s for a secret: %s', (path, line) => {
    expect(added(path, line).findings.filter((f) => f.category === 'security')).toEqual([])
  })

  it('still reports a database URL that carries a password', () => {
    expect(rules(added('.env', 'DATABASE_URL=postgres://app:Xy7kQ9pL@db.acme.io/prod'))).toContain('secret-file-committed')
  })

  it('does not copy a hard-coded credential into the report', () => {
    const result = added('src/a.js', 'const apiKey = "k3y-9f8e7d6c5b4a"')
    expect(JSON.stringify([result.findings, result.comment])).not.toContain('k3y-9f8e7d6c5b4a')
  })
})
