import { AppWindow, Database, FileCode2, FileCog, Globe, KeyRound, MonitorSmartphone, Package, Server } from 'lucide-react'

export const NODE_TYPES = {
  file: { label: 'Changed file', icon: FileCode2 },
  endpoint: { label: 'API endpoint', icon: Globe },
  component: { label: 'UI component', icon: AppWindow },
  client: { label: 'Client code', icon: MonitorSmartphone },
  table: { label: 'Database table', icon: Database },
  service: { label: 'Downstream service', icon: Server },
  env: { label: 'Environment variable', icon: KeyRound },
  config: { label: 'Deploy config', icon: FileCog },
  package: { label: 'Dependency', icon: Package },
}

/** The graph node that best represents a finding. */
export function nodeForFinding(finding, graph) {
  const has = (id) => graph.nodes.some((n) => n.id === id)
  const { type, key, name, table } = finding.subject
  const candidates = [
    type === 'route' && `route:${key}`,
    type === 'env' && `env:${name}`,
    type === 'package' && `pkg:${name}`,
    type === 'table' && table && graph.nodes.find((n) => n.type === 'table' && n.reasons.some((r) => r.findingId === finding.id))?.id,
    `file:${finding.file}`,
    `consumer:${finding.file}`,
  ]
  return candidates.find((id) => id && has(id)) ?? null
}
