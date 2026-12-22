import { analyze } from '../src/engine/analyze.js'
import { PRESETS } from '../src/lib/presets.js'

export const preset = (id) => PRESETS.find((p) => p.id === id)
export const analyzePreset = (id) => analyze(preset(id).diff, preset(id).context)
export const rules = (result, severity) => result.findings.filter((f) => !severity || f.severity === severity).map((f) => f.rule)
export const brokenConsumers = (result) => result.consumers.filter((c) => c.broken).map((c) => c.path).sort()

/** A one-file diff that appends `lines` to `path`. */
export const addLines = (path, ...lines) =>
  [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, `@@ -1 +1,${lines.length + 1} @@`, ' const x = 1', ...lines.map((l) => `+${l}`), ''].join('\n')
