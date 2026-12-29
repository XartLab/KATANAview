// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState, type RefObject } from 'react'
import { isTextEntry } from '../../hotkeys/match'

/** 这次按键归点击下单：指针在面板里、没带修饰键、焦点不在输入框。 */
export const takesStopKey = (
  e: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'target'>,
  over: boolean,
) => over && e.code === 'KeyV' && !e.ctrlKey && !e.metaKey && !e.altKey && !isTextEntry(e.target)

/**
 * 指针停在 root 里时按住 V：点哪儿都挂止损单。
 * 抢在全局快捷键前面收下这个键：图表那边打字会打开品种搜索，不收下的话 V 一按就跳出搜索框。
 */
export function useStopKey(enabled: boolean, root: RefObject<HTMLElement | null>) {
  const [held, set] = useState(false)
  useEffect(() => {
    if (!enabled) return
    const down = (e: KeyboardEvent) => {
      if (!takesStopKey(e, root.current?.matches(':hover') === true)) return
      e.preventDefault()
      e.stopPropagation()
      set(true)
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'KeyV') set(false)
    }
    const clear = () => set(false)
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', clear)
      clear()
    }
  }, [enabled, root])
  return held
}
