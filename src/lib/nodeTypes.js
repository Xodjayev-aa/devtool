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
