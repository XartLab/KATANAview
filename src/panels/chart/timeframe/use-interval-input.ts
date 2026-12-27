// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { PanelContext } from '../../kit/types'
import { editIntervalText, parseIntervalInput, typingRoute } from './interval-input'
import { chooseInterval } from './timeframes'

// 「改周期」小框（IntervalInputDialog）的开关、框里的字，和小框还没拿到焦点时到的键。
//
// 为什么要接早到的键：小框是对话框，挂出来、把焦点挪进输入框要等渲染完；敲得快（`45s` 连着敲、粘贴、自动化）时，第二个键
// 会在焦点还在图上时到，不接住就会又开一个新框、把前面的字丢了。图上的 onKeyDown 在框开着时把键交给 earlyKey，接在框里的字后面。
//
// 敲的数字不可能是周期时（0 开头、第 5 位数字、超过 1440，见 typingRoute）无缝转成品种搜索：已敲的字原样当搜索词，
// 搜索框拿到焦点之前到图上的键（forward）同样接在后面、把搜索词更新，不丢。

export type IntervalInputState = {
  text: string
  opener: HTMLElement | null
  open: boolean
  /** 每次打开加一，给小框当 key：上一次的小框还在退场动画里时再打开，要重建而不是接着用（接着用焦点会落到关闭钮上）。 */
  session: number
}

export function useIntervalInput(ctx: PanelContext) {
  const [state, setState] = useState<IntervalInputState>({ text: '', opener: null, open: false, session: 0 })
  // 开没开、框里写到哪：同步记一份。两个键挨得近（快打、粘贴、自动化）时第二个键到的时候 React 还没重渲染，
  // 读 state 会以为框没开，把前面的字顶掉。
  const live = useRef<{ open: boolean; text: string; forward: string | null }>({ open: false, text: '', forward: null })
  const stopForward = useRef<(() => void) | null>(null)

  /** 品种搜索接手：text 原样当搜索词。搜索框拿到焦点前到图上的键接着往词里加；焦点一进输入框（或 1.5 秒后）收手。 */
  const toSearch = (text: string) => {
    stopForward.current?.()
    live.current = { open: false, text: '', forward: text }
    setState((current) => ({ ...current, open: false }))
    ctx.openDialog({ type: 'instruments', query: text })
    const done = () => {
      document.removeEventListener('focusin', onFocus, true)
      clearTimeout(timer)
      stopForward.current = null
      live.current.forward = null
    }
    const onFocus = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest('input,textarea')) done()
    }
    // 1.5 秒：对话框渲染并把焦点交给搜索框的余量，实测一般几十毫秒；到点还没进框就不再替它接键，免得下一次敲键被当成续写。
    const timer = setTimeout(done, 1500)
    document.addEventListener('focusin', onFocus, true)
    stopForward.current = done
  }
  useEffect(() => () => stopForward.current?.(), [])

  /** 切到框里写的周期；框里的字不合法什么也不做，返回是否切了。 */
  const submit = (text: string): boolean => {
    const parsed = parseIntervalInput(text)
    if (!parsed.ok) return false
    chooseInterval(ctx, { kind: 'time', id: parsed.id })
    live.current = { open: false, text: '', forward: null }
    setState((current) => ({ ...current, open: false }))
    return true
  }

  return {
    open: state.open,
    /** 现在框是不是开着（不等重渲染）。图上的键先问这个。 */
    isOpen: () => live.current.open || live.current.forward !== null,
    /** 敲数字或逗号时打开：数字预填，逗号是空框；opener 是敲键的元素，关上以后焦点还给它。 */
    show: (seed: string, opener: HTMLElement) => {
      if (typingRoute(seed) === 'search') return toSearch(seed)
      live.current = { open: true, text: seed, forward: null }
      setState((current) => ({ text: seed, opener, open: true, session: current.session + 1 }))
    },
    session: state.session,
    /** 框开着、焦点还没进输入框时到图上的键。 */
    earlyKey: (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return
      if (live.current.forward !== null) {
        // 已经转给品种搜索、搜索框还没拿到焦点：键接在搜索词后面；回车此刻选不了东西，吞掉免得落到图上。
        if (event.key === 'Enter') return event.preventDefault()
        const next = editIntervalText(live.current.forward, event.key)
        if (next === null) return
        event.preventDefault()
        toSearch(next)
        return
      }
      if (event.key === 'Enter') {
        event.preventDefault()
        submit(live.current.text)
        return
      }
      const next = editIntervalText(live.current.text, event.key)
      if (next === null) return
      event.preventDefault()
      if (typingRoute(next) === 'search') return toSearch(next)
      live.current.text = next
      setState((current) => ({ ...current, text: next }))
    },
    dialogProps: {
      text: state.text,
      opener: state.opener,
      open: state.open,
      onText: (text: string) => {
        if (typingRoute(text) === 'search') return toSearch(text)
        live.current.text = text
        setState((current) => ({ ...current, text }))
      },
      onSubmit: () => submit(live.current.text),
      onClose: () => {
        if (live.current.forward !== null) return
        live.current = { open: false, text: '', forward: null }
        setState((current) => ({ ...current, open: false }))
      },
    },
  }
}
