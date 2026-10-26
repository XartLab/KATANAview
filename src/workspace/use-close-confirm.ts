// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import type { PanelInstance } from '../panels/kit/types'
import { changedCount, muteFor, shouldConfirmClose, type CloseMuteScope } from './close-confirm'
import type { ConsoleController } from './store'

// 界面上关面板、关工作区的入口先过这里（#750）：要关的里面没有改过的、或者选过不再询问，直接关；否则挂起来等确认框。
// Agent（window.katana）改布局不经这里，从不弹框。

/** 等确认的一次关闭：target 是关面板还是关整个工作区，count 是要关的里面改过的几个，run 是确认以后真正去关。 */
export type CloseRequest = { target: 'panels' | 'workspace'; count: number; run: () => void }

export function useCloseConfirm(controller: ConsoleController) {
  const [pending, setPending] = useState<CloseRequest | null>(null)
  /** 关掉 widgets；返回是不是已经关了（false：在等确认框）。 */
  const request = (target: CloseRequest['target'], widgets: readonly PanelInstance[], run: () => void): boolean => {
    const count = changedCount(widgets)
    if (count === 0 || !shouldConfirmClose(controller.store.state.prefs.closeMute, Date.now())) {
      run()
      return true
    }
    setPending({ target, count, run })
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
