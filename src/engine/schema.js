import { columnKey, maskComments, pairRenames, skipString, splitTopLevel, tableKey } from './lex.js'

// ---------------------------------------------------------------------------
// SQL migrations
// ---------------------------------------------------------------------------

const ID = String.raw`((?:"[^"]+"|\x60[^\x60]+\x60|\w+)(?:\.(?:"[^"]+"|\x60[^\x60]+\x60|\w+))?)`
const unquote = (name) => name.replace(/["`]/g, '').split('.').pop()

/** Split SQL into statements, remembering the line each one starts on. */
export function sqlStatements(lines) {
  const code = maskComments(lines.map((line) => line.text).join('\n'), 'sql')
  const statements = []
  let start = 0
  const push = (end) => {
    const raw = code.slice(start, end)
    const text = raw.trim()
    if (text) {
      const offset = start + raw.indexOf(text[0])
      const lineIndex = code.slice(0, offset).split('\n').length - 1
      statements.push({ text: text.replace(/\s+/g, ' '), line: lines[lineIndex]?.no, changed: lines[lineIndex]?.changed })
    }
    start = end + 1
  }
  for (let i = 0; i < code.length; i++) {
    const c = code[i]
    if (c === "'" || c === '"') {
      i = skipString(code, i) - 1
      continue
    }
    if (c === ';') push(i)
  }
  push(code.length)
  return statements
}

function rescaleFactor(expression) {
  if (!expression) return null
  const times = expression.match(/\*\s*(\d+(?:\.\d+)?)/)
  if (times) return { operator: '×', factor: Number(times[1]) }
  const divided = expression.match(/\/\s*(\d+(?:\.\d+)?)/)
  if (divided) return { operator: '÷', factor: Number(divided[1]) }
  return null
}

function alterAction(table, action) {
  const rx = (pattern) => action.match(new RegExp(pattern, 'i'))
  let m
  if ((m = rx(`^RENAME\\s+TO\\s+${ID}`))) return { kind: 'rename-table', table, newName: unquote(m[1]) }
  if ((m = rx(`^RENAME\\s+(?:COLUMN\\s+)?${ID}\\s+TO\\s+${ID}`))) return { kind: 'rename-column', table, column: unquote(m[1]), newName: unquote(m[2]) }
  if ((m = rx(`^CHANGE\\s+(?:COLUMN\\s+)?${ID}\\s+${ID}`)) && unquote(m[1]) !== unquote(m[2])) return { kind: 'rename-column', table, column: unquote(m[1]), newName: unquote(m[2]) }
  if (rx('^ADD\\s+(?:CONSTRAINT\\s+\\S+\\s+)?(UNIQUE|FOREIGN\\s+KEY|CHECK|PRIMARY\\s+KEY)\\b')) return { kind: 'add-constraint', table, detail: action }
  if ((m = rx(`^ADD\\s+(?:COLUMN\\s+)?(?:IF\\s+NOT\\s+EXISTS\\s+)?${ID}\\s+([\\s\\S]+)$`)) && !/^(constraint|index|key)$/i.test(m[1])) {
    const definition = m[2]
    const required = /NOT\s+NULL/i.test(definition) && !/\bDEFAULT\b|\bSERIAL\b|\bGENERATED\b/i.test(definition)
    return { kind: required ? 'add-required' : 'add-column', table, column: unquote(m[1]), type: definition.split(/\s+/)[0] }
  }
  if (rx('^DROP\\s+CONSTRAINT\\b')) return { kind: 'drop-constraint', table, detail: action }
  if ((m = rx(`^DROP\\s+(?:COLUMN\\s+)?(?:IF\\s+EXISTS\\s+)?${ID}`))) return { kind: 'drop-column', table, column: unquote(m[1]) }
  if ((m = rx(`^(?:ALTER|MODIFY)\\s+(?:COLUMN\\s+)?${ID}\\s+(?:SET\\s+DATA\\s+)?TYPE\\s+([\\s\\S]+?)(?:\\s+USING\\s+([\\s\\S]+))?$`)) || (m = rx(`^MODIFY\\s+(?:COLUMN\\s+)?${ID}\\s+([\\w()]+)`))) {
    return { kind: 'type-change', table, column: unquote(m[1]), type: m[2].trim(), rescale: rescaleFactor(m[3]) }
  }
  if ((m = rx(`^ALTER\\s+(?:COLUMN\\s+)?${ID}\\s+SET\\s+NOT\\s+NULL`))) return { kind: 'set-not-null', table, column: unquote(m[1]) }
  if ((m = rx(`^ALTER\\s+(?:COLUMN\\s+)?${ID}\\s+DROP\\s+DEFAULT`))) return { kind: 'drop-default', table, column: unquote(m[1]) }
  return null
}

/** Interpret one SQL statement as zero or more schema operations. */
export function sqlOperations(statement) {
  const text = statement.text
  const rx = (pattern) => text.match(new RegExp(pattern, 'i'))
  let m
  let operations = []
  if ((m = rx(`^ALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?${ID}\\s+([\\s\\S]+)$`))) {
    const table = unquote(m[1])
    operations = splitTopLevel(m[2]).map((action) => alterAction(table, action)).filter(Boolean)
  } else if ((m = rx('^DROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?([\\s\\S]+?)(?:\\s+(?:CASCADE|RESTRICT))?$'))) {
    operations = splitTopLevel(m[1]).map((name) => ({ kind: 'drop-table', table: unquote(name), cascade: /CASCADE$/i.test(text) }))
  } else if ((m = rx(`^TRUNCATE\\s+(?:TABLE\\s+)?(?:ONLY\\s+)?${ID}`))) {
    operations = [{ kind: 'truncate', table: unquote(m[1]) }]
  } else if ((m = rx(`^CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+(CONCURRENTLY\\s+)?(?:IF\\s+NOT\\s+EXISTS\\s+)?(?:${ID}\\s+)?ON\\s+(?:ONLY\\s+)?${ID}`))) {
    operations = [{ kind: 'create-index', table: unquote(m[3]), concurrently: !!m[1], unique: /UNIQUE/i.test(text) }]
  } else if ((m = rx(`^CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${ID}`))) {
    operations = [{ kind: 'create-table', table: unquote(m[1]) }]
  } else if ((m = rx(`^DROP\\s+INDEX\\s+(?:CONCURRENTLY\\s+)?(?:IF\\s+EXISTS\\s+)?${ID}`))) {
    operations = [{ kind: 'drop-index', table: null, index: unquote(m[1]) }]
  } else if ((m = rx(`^DROP\\s+(VIEW|MATERIALIZED\\s+VIEW|FUNCTION|TYPE|SCHEMA|TRIGGER)\\s+(?:IF\\s+EXISTS\\s+)?${ID}`))) {
    operations = [{ kind: 'drop-object', table: null, object: `${m[1].toUpperCase()} ${unquote(m[2])}` }]
  } else if ((m = rx(`^DELETE\\s+FROM\\s+${ID}`)) && !/\bWHERE\b/i.test(text)) {
    operations = [{ kind: 'full-delete', table: unquote(m[1]) }]
  } else if ((m = rx(`^UPDATE\\s+${ID}\\s+SET\\b`)) && !/\bWHERE\b/i.test(text)) {
    operations = [{ kind: 'full-update', table: unquote(m[1]) }]
  }
  return operations.map((op) => ({ ...op, line: statement.line, statement: text }))
}

// ---------------------------------------------------------------------------
// Prisma schema
// ---------------------------------------------------------------------------

const PRISMA_SCALARS = new Set(['String', 'Int', 'BigInt', 'Float', 'Decimal', 'Boolean', 'DateTime', 'Json', 'Bytes'])

/** Parse model blocks (possibly partial) from one side of a Prisma schema diff. */
export function prismaModels(segments) {
  const models = new Map()
  const modelFor = (name) => {
    if (!models.has(name)) models.set(name, { name, table: null, fields: new Map(), declared: false, line: null })
    return models.get(name)
  }
  for (const segment of segments) {
    let current = segment.header?.match(/^\s*model\s+(\w+)\s*\{/)?.[1] ?? null
    for (const line of segment.lines) {
      const text = line.text.replace(/\/\/.*$/, '')
      const open = text.match(/^\s*model\s+(\w+)\s*\{/)
      if (open) {
        current = open[1]
        const model = modelFor(current)
        model.declared = true
        model.line = line.no
        continue
      }
      if (/^\s*\}/.test(text)) {
        current = null
        continue
      }
      if (/^\s*(enum|datasource|generator|type|view)\s+\w+/.test(text)) {
        current = null
        continue
      }
      if (!current) continue
      const model = modelFor(current)
      model.line ??= line.no
      const map = text.match(/^\s*@@map\(\s*"([^"]+)"/)
      if (map) {
        model.table = map[1]
        continue
      }
      // Types may be dotted or take arguments: `temporal.updatedAt()`, `Unsupported("point")?`.
      const field = text.match(/^\s*([A-Za-z_]\w*)\s+([A-Za-z_][\w.]*)(\([^)]*\))?(\[\])?(\?)?(\s+.*)?$/)
      if (!field || field[1].startsWith('@@')) continue
      const [, name, declaredType, , list, optional, attributes = ''] = field
      const temporal = declaredType.startsWith('temporal.')
      const type = temporal ? 'DateTime' : declaredType
      model.fields.set(name, {
        name,
        type,
        list: !!list,
        optional: !!optional,
        relation: !!list || /@relation/.test(attributes) || (!PRISMA_SCALARS.has(type) && /^[A-Z]/.test(type) && !/@default/.test(attributes)),
        column: attributes.match(/@map\(\s*"([^"]+)"/)?.[1] ?? null,
        unique: /@unique\b/.test(attributes),
        hasDefault: temporal || /@default\b|@updatedAt\b|@onCreate\b/.test(attributes),
        line: line.no,
        changed: line.changed,
      })
    }
  }
  return models
}

/** Compare old/new Prisma models and express differences as schema operations. */
export function prismaOperations(oldModels, newModels) {
  const operations = []
  const tableOf = (name) => newModels.get(name)?.table ?? oldModels.get(name)?.table ?? name
  for (const [name, before] of oldModels) {
    const after = newModels.get(name)
    const table = tableOf(name)
    if (!after) {
      if (before.declared) operations.push({ kind: 'drop-table', table, model: name, line: before.line, side: 'old', statement: `model ${name} removed` })
      continue
    }
    const removed = [...before.fields.values()].filter((f) => !after.fields.has(f.name) && !f.relation)
    const added = [...after.fields.values()].filter((f) => !before.fields.has(f.name) && !f.relation)
    const renames = pairRenames(removed.map((f) => f.name), added.map((f) => f.name))
    for (const field of removed) {
      const renamedTo = renames.get(field.name)
      const target = renamedTo ? after.fields.get(renamedTo) : null
      if (target && target.type === field.type) {
        const oldColumn = field.column ?? field.name
        const newColumn = target.column ?? target.name
        operations.push({ kind: 'rename-column', table, column: oldColumn, newName: newColumn, field: field.name, newField: target.name, model: name, codeOnly: columnKey(oldColumn) === columnKey(newColumn), line: target.line, statement: `${name}.${field.name} → ${name}.${target.name}` })
      } else {
        operations.push({ kind: 'drop-column', table, column: field.column ?? field.name, field: field.name, model: name, line: field.line, side: 'old', statement: `${name}.${field.name} removed` })
      }
    }
    const renamedTargets = new Set(removed.map((f) => renames.get(f.name)).filter(Boolean))
    for (const field of added) {
      if (renamedTargets.has(field.name)) continue
      const column = field.column ?? field.name
      const required = !field.optional && !field.hasDefault
      operations.push({ kind: required ? 'add-required' : 'add-column', table, column, field: field.name, model: name, type: field.type, line: field.line, statement: `${name}.${field.name} ${field.type}${field.optional ? '?' : ''} added` })
    }
    for (const [fieldName, old] of before.fields) {
      const next = after.fields.get(fieldName)
      if (!next || old.relation) continue
      const base = { table, column: next.column ?? fieldName, field: fieldName, model: name, line: next.line }
      if (old.type !== next.type) operations.push({ ...base, kind: 'type-change', type: next.type, fromType: old.type, statement: `${name}.${fieldName} ${old.type} → ${next.type}` })
      if (old.optional && !next.optional) operations.push({ ...base, kind: 'set-not-null', statement: `${name}.${fieldName} is now required` })
      if (!old.unique && next.unique) operations.push({ ...base, kind: 'add-constraint', detail: 'UNIQUE', statement: `${name}.${fieldName} @unique added` })
    }
  }
  for (const [name, model] of newModels) {
    if (!oldModels.has(name) && model.declared) operations.push({ kind: 'create-table', table: model.table ?? name, model: name, line: model.line, statement: `model ${name} added` })
  }
  return operations
}

/** `enum Name { A B }` blocks as name → (value → line number). */
export function prismaEnums(segments) {
  const enums = new Map()
  const add = (name) => enums.get(name) ?? enums.set(name, new Map()).get(name)
  for (const segment of segments) {
    let current = segment.header?.match(/^\s*enum\s+(\w+)\s*\{/)?.[1] ?? null
    for (const line of segment.lines) {
      const text = line.text.replace(/\/\/.*$/, '').trim()
      const open = text.match(/^enum\s+(\w+)\s*\{/)
      if (open) {
        current = open[1]
        add(current)
        continue
      }
      if (/^\}/.test(text) || /^(model|datasource|generator|type|view)\s+\w+/.test(text)) current = null
      const value = current && text.match(/^([A-Za-z_]\w*)(?:\s+@map\(.*\))?$/)?.[1]
      if (value) add(current).set(value, line.no)
    }
  }
  return enums
}

/** Values that disappear from an enum that still exists. */
export function removedEnumValues(oldEnums, newEnums) {
  return [...oldEnums].flatMap(([enumName, values]) => {
    const next = newEnums.get(enumName)
    if (!next) return []
    return [...values].filter(([value]) => !next.has(value)).map(([value, line]) => ({ enumName, value, line }))
  })
}

const OP_FAMILY = {
  'rename-column': 'remove', 'drop-column': 'remove', 'type-change': 'type', 'add-required': 'required',
  'set-not-null': 'required', 'drop-table': 'table', 'rename-table': 'table', 'create-table': 'create', 'add-constraint': 'constraint',
}

export const operationKey = (op) =>
  `${OP_FAMILY[op.kind] ?? op.kind}:${op.table ? tableKey(op.table) : ''}:${op.column ? columnKey(op.column) : ''}`

/** SQL is authoritative; a matching Prisma change is recorded as `alsoIn` instead of a duplicate. */
export function mergeOperations(sqlOps, prismaOps) {
  const merged = sqlOps.map((op) => ({ ...op, alsoIn: [] }))
  const index = new Map(merged.map((op) => [operationKey(op), op]))
  for (const op of prismaOps) {
    const match = index.get(operationKey(op))
    if (match) {
      match.alsoIn.push({ file: op.file, line: op.line, statement: op.statement })
      match.field ??= op.field
      match.model ??= op.model
    } else merged.push({ ...op, alsoIn: [] })
  }
  return merged
}
