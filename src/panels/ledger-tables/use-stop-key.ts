// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react'
import { appWindows } from '../../hotkeys/app-windows'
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
  const bound = useRef<{ element: HTMLElement; stop: () => void } | null>(null)
  const change = useEffectEvent((next: boolean) => set(next))
  // 面板内容可能晚于开关出现、也可能换成新元素：每次画完核对，没变就不重绑（重绑会丢掉正按着的 V）
  useEffect(() => {
    const element = enabled ? root.current : null
    if ((bound.current?.element ?? null) === element) return
    bound.current?.stop()
    bound.current = element && { element, stop: listenStopKey(element, (next) => change(next)) }
  })
  useEffect(
    () => () => {
      bound.current?.stop()
      bound.current = null
    },
    [],
  )
  return held
}

/**
 * 按键只送到有焦点的窗口，鼠标可以停在另一个窗口的面板上，所以主窗口和浮窗都听；
 * 指针每次进来再认一遍有哪些窗口。浮窗文档里 :hover 不可靠，悬停也自己记。
 */
export function listenStopKey(root: HTMLElement, set: (held: boolean) => void) {
  let over = false
  const bound = new Map<Window, () => void>()
  const down = (e: KeyboardEvent) => {
    if (!takesStopKey(e, over || root.matches(':hover'))) return
    e.preventDefault()
    e.stopPropagation()
    set(true)
  }
  const up = (e: KeyboardEvent) => {
    if (e.code === 'KeyV') set(false)
  }
  // 点浮窗会把焦点从主窗口带过去，这时 V 还按着；焦点离开了全部窗口才算松开
  const blur = () =>
    void setTimeout(() => {
      if (!appWindows().some((win) => win.document.hasFocus())) set(false)
    })
  const bind = () => {
    for (const win of appWindows()) {
      if (bound.has(win)) continue
      win.addEventListener('keydown', down, true)
      win.addEventListener('keyup', up)
      win.addEventListener('blur', blur)
      bound.set(win, () => {
        win.removeEventListener('keydown', down, true)
        win.removeEventListener('keyup', up)
        win.removeEventListener('blur', blur)
      })
    }
  }
  const enter = () => {
    over = true
    bind()
  }
  const leave = () => {
    over = false
  }
  root.addEventListener('pointerover', enter)
  root.addEventListener('pointerleave', leave)
  bind()
  return () => {
    root.removeEventListener('pointerover', enter)
    root.removeEventListener('pointerleave', leave)
    for (const release of bound.values()) release()
    set(false)
  }
}
