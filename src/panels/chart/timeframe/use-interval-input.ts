// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { PanelContext } from '../../kit/types'
import { editIntervalText, parseIntervalInput, typingRoute } from './interval-input'
import { relayKey, startRelay, type Relay, type RelayKey } from './search-relay'
import { chooseInterval } from './timeframes'

// 「改周期」小框（IntervalInputDialog）的开关、框里的字，和小框还没拿到焦点时到的键。
//
// 为什么要接早到的键：小框是对话框，挂出来、把焦点挪进输入框要等渲染完；敲得快（`45s` 连着敲、粘贴、自动化）时，第二个键
// 会在焦点还在图上时到，不接住就会又开一个新框、把前面的字丢了。图上的 onKeyDown 在框开着时把键交给 earlyKey，接在框里的字后面。
//
// 敲的数字不可能是周期时（0 开头、第 5 位数字、超过 1440，见 typingRoute）无缝转成品种搜索：已敲的字原样当搜索词。
// 从转搜索开始到搜索框真正拿到焦点（或关掉）为止，图上到的键都按顺序攒着（search-relay.ts），焦点一进搜索框就一起交给它：
// 字接在搜索词后面，回车等结果出来再选中，Esc 清空并关掉。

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
  const live = useRef<{ open: boolean; text: string; relay: Relay | null }>({ open: false, text: '', relay: null })
  const driver = useRef<{ stop: () => void; cancel: () => void } | null>(null)

  /** 品种搜索接手：text 原样当搜索词，搜索框拿到焦点前到图上的键攒在 relay 里，焦点一进搜索框一起交给它（见 search-relay.ts）。 */
  const toSearch = (text: string) => {
    driver.current?.stop()
    live.current = { open: false, text: '', relay: startRelay(text) }
    setState((current) => ({ ...current, open: false }))
    ctx.openDialog({ type: 'instruments', query: text })
    let frames = 0
    let seen = false
    let frame = 0
    let closing = false
    const searchBox = () => document.querySelector('.kc-ss')
    const stop = () => {
      document.removeEventListener('focusin', onFocus, true)
      cancelAnimationFrame(frame)
      driver.current = null
      live.current.relay = null
    }
    // 取消（Esc）：弹层挂上来以后它的 Esc 监听才注册，所以晚两帧再按；关掉以后，取消期间到的键照「重新开始敲」处理。
    // 这段时间 relay 一直开着接键（isOpen 为真），不让新键去开别的框、被这一下 Esc 关掉。
    const dismiss = () => {
      if (closing) return
      closing = true
      document.removeEventListener('focusin', onFocus, true)
      cancelAnimationFrame(frame)
      const needEscape = searchBox() !== null
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (needEscape) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          requestAnimationFrame(() => {
            const after = live.current.relay?.after ?? []
            stop()
            restart(after)
          })
        }),
      )
    }
    const handOver = () => {
      const relay = live.current.relay
      if (relay?.cancelled) return dismiss()
      stop()
      if (relay === null) return
      if (relay.text === text && !relay.submit) return
      ctx.openDialog({ type: 'instruments', query: relay.text, ...(relay.submit ? { enter: true } : {}) })
    }
    const onFocus = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest('.kc-ss input')) handOver()
    }
    // 弹层没挂上来（挂上来要几帧）或挂上来又关了：攒的键丢掉，不落到别处（取消过的除外：取消以后的键重新开始敲）。
    // 靠帧数、不靠时钟，后台页不走帧也不会误丢。
    const watch = () => {
      if (searchBox()) seen = true
      else if (seen || ++frames > 10) return live.current.relay?.cancelled ? dismiss() : stop()
      if (seen && live.current.relay?.cancelled) return dismiss()
      frame = requestAnimationFrame(watch)
    }
    frame = requestAnimationFrame(watch)
    document.addEventListener('focusin', onFocus, true)
    driver.current = { stop, cancel: () => (searchBox() ? dismiss() : undefined) }
  }

  /** 搜索被 Esc 取消以后，取消期间敲的键按「重新开始敲」处理：第一个能起头的键（数字、逗号、字母）开新的一轮，后面的接着往里敲。 */
  const restart = (keys: readonly RelayKey[]) => {
    const start = keys.findIndex(
      (item) => /^[0-9,a-zA-Z]$/.test(item.key) && !item.altKey && !item.ctrlKey && !item.metaKey,
    )
    if (start < 0) return
    const first = keys[start].key
    if (/^[a-zA-Z]$/.test(first)) toSearch(first.toUpperCase())
    else show(first === ',' ? '' : first, (document.activeElement as HTMLElement | null) ?? document.body)
    for (const item of keys.slice(start + 1)) feed(item)
  }

  /** 一个键：框或搜索接手期间到的键怎么处理；返回要不要拦下。 */
  const feed = (key: RelayKey): boolean => {
    const relay = live.current.relay
    if (relay !== null) {
      const step = relayKey(relay, key)
      live.current.relay = step.relay
      if (step.relay.cancelled && !relay.cancelled) driver.current?.cancel()
      return step.swallow
    }
    if (key.altKey || key.ctrlKey || key.metaKey) return false
    if (key.key === 'Enter') {
      submit(live.current.text)
      return true
    }
    const next = editIntervalText(live.current.text, key.key)
    if (next === null) return false
    if (typingRoute(next) === 'search') toSearch(next)
    else {
      live.current.text = next
      setState((current) => ({ ...current, text: next }))
    }
    return true
  }

  /** 敲数字或逗号时打开：数字预填，逗号是空框；opener 是敲键的元素，关上以后焦点还给它。 */
  const show = (seed: string, opener: HTMLElement) => {
    if (typingRoute(seed) === 'search') return toSearch(seed)
    live.current = { open: true, text: seed, relay: null }
    setState((current) => ({ text: seed, opener, open: true, session: current.session + 1 }))
  }
  useEffect(() => () => driver.current?.stop(), [])

  /** 切到框里写的周期；框里的字不合法什么也不做，返回是否切了。 */
  const submit = (text: string): boolean => {
    const parsed = parseIntervalInput(text)
    if (!parsed.ok) return false
    chooseInterval(ctx, { kind: 'time', id: parsed.id })
    live.current = { open: false, text: '', relay: null }
    setState((current) => ({ ...current, open: false }))
    return true
  }

  return {
    open: state.open,
    /** 现在框是不是开着（不等重渲染）。图上的键先问这个。 */
    isOpen: () => live.current.open || live.current.relay !== null,
    show,
    session: state.session,
    /** 框开着、焦点还没进输入框时到图上的键。 */
    earlyKey: (event: KeyboardEvent) => {
      if (!feed(event)) return
      event.preventDefault()
      event.stopPropagation()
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
        if (live.current.relay !== null) return
        live.current = { open: false, text: '', relay: null }
        setState((current) => ({ ...current, open: false }))
      },
    },
  }
}
