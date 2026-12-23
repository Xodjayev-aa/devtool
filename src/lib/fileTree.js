// Changed paths → a folder tree. Folders with a single subfolder are joined, as in most editors.
export function buildTree(files) {
  const root = { dirs: new Map(), files: [] }
  for (const file of files) {
    const parts = file.path.split('/')
    let node = root
    for (const part of parts.slice(0, -1)) {
      if (!node.dirs.has(part)) node.dirs.set(part, { dirs: new Map(), files: [] })
      node = node.dirs.get(part)
    }
    node.files.push({ type: 'file', name: parts.at(-1), path: file.path, file })
  }

  const list = (node, prefix) => {
    const dirs = [...node.dirs].map(([name, child]) => {
      let label = name
      let current = child
      while (current.files.length === 0 && current.dirs.size === 1) {
        const [[nextName, next]] = current.dirs
        label += `/${nextName}`
        current = next
      }
      const path = prefix ? `${prefix}/${label}` : label
      return { type: 'dir', name: label, path, children: list(current, path) }
    })
    dirs.sort((a, b) => a.name.localeCompare(b.name))
    return [...dirs, ...node.files.sort((a, b) => a.name.localeCompare(b.name))]
  }
  return list(root, '')
}

/** Files in the order the tree shows them. */
export const flattenTree = (nodes) => nodes.flatMap((node) => (node.type === 'dir' ? flattenTree(node.children) : [node.file]))
