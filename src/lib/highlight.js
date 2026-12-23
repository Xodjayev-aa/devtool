// Syntax highlighting with Prism, returned as plain token lines so React draws every character.
import './prismSetup.js'
import Prism from 'prismjs'
import 'prismjs/components/prism-markup.js'
import 'prismjs/components/prism-css.js'
import 'prismjs/components/prism-clike.js'
import 'prismjs/components/prism-javascript.js'
import 'prismjs/components/prism-jsx.js'
import 'prismjs/components/prism-typescript.js'
import 'prismjs/components/prism-tsx.js'
import 'prismjs/components/prism-bash.js'
import 'prismjs/components/prism-json.js'
import 'prismjs/components/prism-yaml.js'
import 'prismjs/components/prism-toml.js'
import 'prismjs/components/prism-python.js'
import 'prismjs/components/prism-sql.js'
import 'prismjs/components/prism-go.js'
import 'prismjs/components/prism-rust.js'
import 'prismjs/components/prism-java.js'
import 'prismjs/components/prism-ruby.js'
import 'prismjs/components/prism-markup-templating.js'
import 'prismjs/components/prism-php.js'
import 'prismjs/components/prism-markdown.js'
import 'prismjs/components/prism-scss.js'
import 'prismjs/components/prism-graphql.js'
import 'prismjs/components/prism-docker.js'

Prism.languages.prisma = {
  comment: /\/\/.*/,
  string: /"(?:\\.|[^"\\\r\n])*"/,
  keyword: /\b(?:model|enum|datasource|generator|type|view)\b/,
  builtin: /\b(?:String|Int|BigInt|Float|Decimal|Boolean|DateTime|Json|Bytes)\b/,
  function: /@{1,2}[\w.]+/,
  number: /\b\d+(?:\.\d+)?\b/,
  boolean: /\b(?:true|false)\b/,
  punctuation: /[{}[\](),?]/,
}

const BY_EXTENSION = {
  js: 'jsx', jsx: 'jsx', mjs: 'jsx', cjs: 'jsx', ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx',
  json: 'json', jsonc: 'json', yml: 'yaml', yaml: 'yaml', toml: 'toml', py: 'python', sql: 'sql', prisma: 'prisma',
  sh: 'bash', bash: 'bash', zsh: 'bash', env: 'bash', css: 'css', scss: 'scss', html: 'markup', xml: 'markup', svg: 'markup', vue: 'markup', svelte: 'markup',
  go: 'go', rs: 'rust', java: 'java', rb: 'ruby', php: 'php', md: 'markdown', mdx: 'markdown', graphql: 'graphql', gql: 'graphql',
}
const ALIASES = { ts: 'typescript', js: 'jsx', javascript: 'jsx', sh: 'bash', html: 'markup', py: 'python' }

export function languageFor(path = '') {
  const name = path.split('/').pop().toLowerCase()
  if (name === 'dockerfile' || name.endsWith('.dockerfile')) return 'docker'
  if (name.startsWith('.env')) return 'bash'
  return BY_EXTENSION[name.split('.').pop()] ?? null
}

const CLASSES = {
  comment: 'comment', prolog: 'comment', doctype: 'comment', cdata: 'comment',
  string: 'string', char: 'string', 'attr-value': 'string', 'template-string': 'string', regex: 'string', 'template-punctuation': 'string',
  keyword: 'keyword', boolean: 'keyword', null: 'keyword', important: 'keyword', atrule: 'keyword',
  number: 'number', constant: 'number', symbol: 'number',
  function: 'function', 'function-variable': 'function', method: 'function',
  'class-name': 'type', 'maybe-class-name': 'type', builtin: 'type',
  operator: 'punct', punctuation: 'punct', 'interpolation-punctuation': 'punct',
  tag: 'tag', selector: 'tag',
  'attr-name': 'property', property: 'property', key: 'property',
  interpolation: '',
}

const classFor = (token) => {
  for (const name of [token.type, ...[token.alias ?? []].flat()]) {
    if (name in CLASSES) return CLASSES[name]
  }
  return undefined
}

/** Longer input is shown without colour rather than stalling the page. */
export const HIGHLIGHT_LIMIT = 120_000

/** Source → one array of `{ t, c }` tokens per line. */
export function tokenLines(source, language) {
  const grammar = Prism.languages[ALIASES[language] ?? language]
  if (!grammar || source.length > HIGHLIGHT_LIMIT) return source.split('\n').map((t) => (t ? [{ t, c: '' }] : []))
  const lines = [[]]
  const walk = (node, inherited) => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child, inherited)
    } else if (typeof node === 'string') {
      node.split('\n').forEach((part, i) => {
        if (i) lines.push([])
        if (part) lines.at(-1).push({ t: part, c: inherited })
      })
    } else {
      walk(node.content, classFor(node) ?? inherited)
    }
  }
  walk(Prism.tokenize(source, grammar), '')
  return lines
}

/**
 * Colour a diff hunk by hunk, each side as one block, so comments and strings that
 * span lines stay correct. Returns a map from parsed line objects to their tokens.
 */
export function tokensForHunks(hunks, language) {
  const tokens = new Map()
  let budget = HIGHLIGHT_LIMIT * 2
  for (const hunk of hunks) {
    for (const skip of ['+', '-']) {
      const lines = hunk.lines.filter((line) => line.type !== skip)
      const source = lines.map((line) => line.text).join('\n')
      budget -= source.length
      if (budget < 0) return tokens
      tokenLines(source, language).forEach((list, i) => tokens.set(lines[i], list))
    }
  }
  return tokens
}
