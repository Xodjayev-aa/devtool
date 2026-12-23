import { cx } from '../ui.jsx'

/**
 * A draggable hairline between panes; arrow keys resize too. `side` names the pane whose
 * size is `value`: pixels for `left` and `right`, percent of the parent for `top`.
 */
export default function Splitter({ label, value, min, max, side, onChange }) {
  const horizontal = side === 'top'
  const clamp = (next) => Math.round(Math.min(max, Math.max(min, next)))
  const direction = side === 'right' ? -1 : 1
  return (
    <div
      role="separator"
      aria-orientation={horizontal ? 'horizontal' : 'vertical'}
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      className={cx(
        'relative z-10 shrink-0 bg-line outline-none after:absolute hover:bg-zinc-500 focus-visible:bg-zinc-300 active:bg-zinc-300',
        horizontal ? 'h-px w-full cursor-row-resize after:inset-x-0 after:-top-[3px] after:-bottom-[3px]' : 'w-px cursor-col-resize after:inset-y-0 after:-right-[3px] after:-left-[3px]',
      )}
      onPointerDown={(event) => {
        event.preventDefault()
        const target = event.currentTarget
        const start = horizontal ? event.clientY : event.clientX
        const scale = horizontal ? 100 / target.parentElement.clientHeight : 1
        const from = value
        target.setPointerCapture(event.pointerId)
        const move = (e) => onChange(clamp(from + ((horizontal ? e.clientY : e.clientX) - start) * scale * direction))
        const stop = () => {
          target.removeEventListener('pointermove', move)
          target.removeEventListener('pointerup', stop)
          target.removeEventListener('pointercancel', stop)
        }
        target.addEventListener('pointermove', move)
        target.addEventListener('pointerup', stop)
        target.addEventListener('pointercancel', stop)
      }}
      onKeyDown={(event) => {
        const step = (horizontal ? { ArrowUp: -4, ArrowDown: 4 } : { ArrowLeft: -16, ArrowRight: 16 })[event.key]
        if (!step) return
        event.preventDefault()
        onChange(clamp(value + step * direction))
      }}
    />
  )
}
