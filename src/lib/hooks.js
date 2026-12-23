import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'

// The old app name, kept so that saved preferences survive the rename.
const PREFIX = 'blastradius.'

/** State remembered between visits. Falls back to plain state when storage is unavailable. */
export function useStored(key, initial) {
  const [value, setValue] = useState(() => {
    try {
      const saved = localStorage.getItem(PREFIX + key)
      return saved === null ? initial : JSON.parse(saved)
    } catch {
      return initial
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(PREFIX + key, JSON.stringify(value))
    } catch {
      // Not persisted; nothing else depends on it.
    }
  }, [key, value])
  return [value, setValue]
}

export function useMediaQuery(query) {
  const subscribe = useCallback(
    (onChange) => {
      const media = matchMedia(query)
      media.addEventListener('change', onChange)
      return () => media.removeEventListener('change', onChange)
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => matchMedia(query).matches)
}
