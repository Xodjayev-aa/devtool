import authContext from '../samples/auth-refactor/context.txt?raw'
import authDiff from '../samples/auth-refactor/change.diff?raw'
import schemaContext from '../samples/schema-migration/context.txt?raw'
import schemaDiff from '../samples/schema-migration/change.diff?raw'

export const PRESETS = [
  {
    id: 'auth',
    label: 'Preset 1: Breaking Auth Change',
    short: 'Breaking Auth Change',
    description: 'JWT cookie migration + payment API refactor',
    diff: authDiff,
    context: authContext,
  },
  {
    id: 'schema',
    label: 'Preset 2: Database Schema Migration',
    short: 'Database Schema Migration',
    description: 'Prisma + SQL multi-tenant migration',
    diff: schemaDiff,
    context: schemaContext,
  },
]
