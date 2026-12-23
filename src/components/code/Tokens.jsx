/** One highlighted line. `mark` is a [start, end) character range that changed within the line. */
export default function Tokens({ tokens, text, mark, markClass }) {
  const list = tokens ?? [{ t: text, c: '' }]
  if (!mark) {
    return list.map((token, i) => (token.c ? <span key={i} className={`tok-${token.c}`}>{token.t}</span> : token.t))
  }
  const [from, to] = mark
  const out = []
  let at = 0
  for (const token of list) {
    const end = at + token.t.length
    // Split the token where it crosses the edges of the changed range.
    const cuts = [at, ...[from, to].filter((c) => c > at && c < end), end]
    for (let i = 0; i < cuts.length - 1; i++) {
      const piece = token.t.slice(cuts[i] - at, cuts[i + 1] - at)
      const changed = cuts[i] >= from && cuts[i] < to
      out.push(
        <span key={out.length} className={[token.c && `tok-${token.c}`, changed && markClass].filter(Boolean).join(' ') || undefined}>
          {piece}
        </span>,
      )
    }
    at = end
  }
  return out
}
