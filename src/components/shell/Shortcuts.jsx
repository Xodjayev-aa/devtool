import { Dialog, Kbd } from '../ui.jsx'
import { isMac } from './CommandBar.jsx'

const mod = isMac ? '⌘' : 'Ctrl'

const SHORTCUTS = [
  [[mod, 'K'], 'Command bar'],
  [[mod, '↵'], 'Analyze edited input'],
  [['1'], 'Canvas'],
  [['2'], 'Diff'],
  [['3'], 'Canvas and diff'],
  [['J'], 'Next finding'],
  [['K'], 'Previous finding'],
  [['U'], 'Split or unified diff'],
  [['['], 'Show or hide explorer'],
  [[']'], 'Show or hide inspector'],
  [['Esc'], 'Close or clear selection'],
  [['?'], 'This list'],
]

export default function Shortcuts({ open, onClose }) {
  return (
    <Dialog open={open} onClose={onClose} title="Keyboard shortcuts" className="!w-[min(380px,calc(100vw-24px))]">
      <dl className="overflow-auto px-4 py-2">
        {SHORTCUTS.map(([keys, label]) => (
          <div key={label} className="flex h-8 items-center justify-between border-b last:border-b-0">
            <dt className="text-[12.5px] text-zinc-300">{label}</dt>
            <dd className="flex gap-0.5">
              {keys.map((key) => (
                <Kbd key={key}>{key}</Kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </Dialog>
  )
}
