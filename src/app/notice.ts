// Short message over the main window (web-only): result of loading a file.
// Kept as i18n keys, not text, so that it follows a language change
import { useSyncExternalStore } from 'react'

export interface Notice {
  kind: 'ok' | 'error' | 'info'
  keys: string[] // sentences, shown one after another
  vars: Record<string, string>
  copy?: string // command shown below the text, with a button that copies it
}

const OK_MS = 10000 // a success message closes by itself, the others stay until dismissed

let notice: Notice | null = null
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

export function showNotice(next: Notice | null): void {
  clearTimeout(timer)
  notice = next
  if (next?.kind === 'ok') timer = setTimeout(() => showNotice(null), OK_MS)
  for (const l of listeners) l()
}

export function useNotice(): Notice | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => notice,
  )
}
