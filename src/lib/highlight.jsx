const KEYWORDS = {
  js: 'const|let|var|function|return|import|from|export|default|async|await|if|else|new|typeof|as|class|throw|try|catch|for|of|in|type|interface|null|undefined|true|false',
  sql: 'ALTER|TABLE|ADD|COLUMN|DROP|UPDATE|SET|WHERE|IS|NOT|NULL|CREATE|INDEX|CONCURRENTLY|ON|SELECT|FROM|VIEW|AS|TYPE|TEXT|UUID|BIGINT|INTEGER|UNIQUE|INSERT|INTO|DELETE|RENAME|TO|count',
  bash: 'npm|npx|echo|grep|pg_dump|openssl|curl',
  prisma: 'model|String|Int|BigInt|DateTime|Boolean|Decimal|Float',
}
const ALIASES = { ts: 'js', tsx: 'js', jsx: 'js', javascript: 'js', typescript: 'js', sh: 'bash' }

const patterns = new Map()
function patternFor(language) {
  if (!patterns.has(language)) {
    const comment = language === 'sql' ? '--[^\\n]*' : language === 'bash' ? '(?<=^|\\s)#[^\\n]*' : '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/'
    const keywords = KEYWORDS[language]
    patterns.set(
      language,
      new RegExp(
        `(${comment})|('(?:\\\\.|[^'\\\\\\n])*'|"(?:\\\\.|[^"\\\\\\n])*"|\`(?:\\\\.|[^\`\\\\])*\`)|(?<![\\w$])(${keywords})(?![\\w$])|(?<![\\w$.])(\\d+n?)(?![\\w$])`,
        language === 'sql' ? 'gi' : 'g',
      ),
    )
  }
  return patterns.get(language)
}

const CLASSES = ['text-zinc-500 italic', 'text-emerald-300/90', 'text-violet-300', 'text-amber-300/90']

/** A small tokenizer: enough colour for snippets without a highlighting library. */
export function highlight(source, language) {
  const lang = ALIASES[language] ?? language
  if (!KEYWORDS[lang]) return source
  const out = []
  let last = 0
  for (const match of source.matchAll(patternFor(lang))) {
    const group = match.slice(1).findIndex((value) => value !== undefined)
    if (match.index > last) out.push(source.slice(last, match.index))
    out.push(
      <span key={match.index} className={CLASSES[group]}>
        {match[0]}
      </span>,
    )
    last = match.index + match[0].length
  }
  out.push(source.slice(last))
  return out
}
