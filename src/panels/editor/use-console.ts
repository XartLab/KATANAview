// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useState } from 'react'
import { uiNow } from '../../time/ui-clock'

export type ConsoleEntry = {
  at: number
  level: 'state' | 'warning' | 'error'
  text: string
  /** 源码行，从 1 起；点一下跳过去。 */
  line?: number
}

/** 控制台最多留这么多条。 */
const CONSOLE_LIMIT = 200

/** 底下说的那一句，和控制台里记着的每一句。 */
export function useConsole() {
  const [note, show] = useState('')
  const [entries, setEntries] = useState<ConsoleEntry[]>([])
  const say = useCallback((text: string, level: ConsoleEntry['level'] = 'warning', line?: number) => {
    show(text)
    if (!text) return
    const entry = { at: uiNow(), level, text, line }
    setEntries((list) => [entry, ...list].slice(0, CONSOLE_LIMIT))
  }, [])
  const setNote = useCallback((text: string) => say(text), [say])
  return { note, entries, say, setNote }
}
