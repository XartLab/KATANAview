// SPDX-License-Identifier: AGPL-3.0-only
import { useState, type KeyboardEvent } from 'react'
import type { PanelContext } from '../../kit/types'
import { editIntervalText, parseIntervalInput } from './interval-input'
import { chooseInterval } from './timeframes'

// 「改周期」小框（IntervalInputDialog）的开关、框里的字，和小框还没拿到焦点时到的键。
//
// 为什么要接早到的键：小框是对话框，挂出来、把焦点挪进输入框要等渲染完；敲得快（`45s` 连着敲、粘贴、自动化）时，第二个键
// 会在焦点还在图上时到，不接住就会又开一个新框、把前面的字丢了。图上的 onKeyDown 在框开着时把键交给 earlyKey，接在框里的字后面。

export type IntervalInputState = {
  text: string
  opener: HTMLElement | null
  open: boolean
  /** 每次打开加一，给小框当 key：上一次的小框还在退场动画里时再打开，要重建而不是接着用（接着用焦点会落到关闭钮上）。 */
  session: number
}

export function useIntervalInput(ctx: PanelContext) {
  const [state, setState] = useState<IntervalInputState>({ text: '', opener: null, open: false, session: 0 })

  /** 切到框里写的周期；框里的字不合法什么也不做，返回是否切了。 */
  const submit = (text: string): boolean => {
    const parsed = parseIntervalInput(text)
    if (!parsed.ok) return false
    chooseInterval(ctx, { kind: 'time', id: parsed.id })
    setState((current) => ({ ...current, open: false }))
    return true
  }

  return {
    open: state.open,
    /** 敲数字或逗号时打开：数字预填，逗号是空框；opener 是敲键的元素，关上以后焦点还给它。 */
    show: (seed: string, opener: HTMLElement) =>
      setState((current) => ({ text: seed, opener, open: true, session: current.session + 1 })),
    session: state.session,
    /** 框开着、焦点还没进输入框时到图上的键。 */
    earlyKey: (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return
      if (event.key === 'Enter') {
        event.preventDefault()
        submit(state.text)
        return
      }
      const next = editIntervalText(state.text, event.key)
      if (next === null) return
      event.preventDefault()
      setState((current) => ({ ...current, text: next }))
    },
    dialogProps: {
      text: state.text,
      opener: state.opener,
      open: state.open,
      onText: (text: string) => setState((current) => ({ ...current, text })),
      onSubmit: () => submit(state.text),
      onClose: () => setState((current) => ({ ...current, open: false })),
    },
  }
}
