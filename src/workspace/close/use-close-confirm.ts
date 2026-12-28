// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import type { PanelInstance } from '../../panels/kit/types'
import { changedCount, muteFor, shouldConfirmClose, type CloseMuteScope } from './close-confirm'
import type { ConsoleController } from '../store'

// 界面上关面板、关工作区、替换面板（#1323，替换一样丢掉改动）的入口先过这里（#750）：要关的里面没有改过的、或者选过不再询问，直接关；否则挂起来等确认框。
// Agent（window.katana）改布局不经这里，从不弹框。

/**
 * 等确认的一次关闭：target 是关面板、关整个工作区，还是把面板替换成别的（replace，正文写「替换以后」），count 是要关的里面改过的几个，
 * run 是确认以后真正去关（或替换）。静音设置三者共用「关闭面板前确认」。
 * focusAfter：确认框关上以后焦点落到哪（closed：确认关了还是取消了）；不给就回到宿主记下的打开它的控件。
 * 标签条用它把焦点交给关掉以后的相邻标签（#471 的「关掉以后焦点落到相邻标签」在确认这条路上也成立）。
 */
export type CloseRequest = {
  target: 'panels' | 'workspace' | 'replace'
  count: number
  run: () => void
  focusAfter?: CloseFocus
}

/** 确认框关上以后焦点落到哪个元素；返回 null 是交给默认（回到打开它的控件）。 */
export type CloseFocus = (closed: boolean) => HTMLElement | null

export function useCloseConfirm(controller: ConsoleController) {
  const [pending, setPending] = useState<CloseRequest | null>(null)
  /** 关掉 widgets；返回是不是已经关了（false：在等确认框）。 */
  const request = (
    target: CloseRequest['target'],
    widgets: readonly PanelInstance[],
    run: () => void,
    focusAfter?: CloseFocus,
  ): boolean => {
    const count = changedCount(widgets)
    if (count === 0 || !shouldConfirmClose(controller.store.state.prefs.closeMute, Date.now())) {
      run()
      return true
    }
    setPending({ target, count, run, focusAfter })
    return false
  }
  const cancel = () => setPending(null)
  const confirm = (mute: CloseMuteScope | null) => {
    if (mute) controller.setCloseMute(muteFor(mute, Date.now()))
    pending?.run()
    setPending(null)
  }
  return { pending, request, cancel, confirm }
}
