// Runs the analysis off the main thread, so a large pull request never freezes the page.
import { analyze } from './analyze.js'
import { parseContext } from './impact.js'
import { parseDiff } from './diff.js'

self.onmessage = ({ data: { id, diff, context } }) => {
  try {
    const result = analyze(diff, context)
    // The diff viewer needs the hunks, and the context files for showing consumers.
    const sources = parseContext(context).map(({ path, content }) => ({ path, content }))
    self.postMessage({ id, result, files: parseDiff(diff).files, sources })
  } catch (error) {
    console.error(error)
    self.postMessage({ id, error: String(error?.message ?? error) })
  }
}
