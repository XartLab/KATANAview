// SPDX-License-Identifier: AGPL-3.0-only
import type { ActionResult, PanelAction, PanelContext } from './types'

// 设置栏的入口与焦点（#352）：打开时记下是谁点的，关闭时把焦点还给它（键盘用户不会被丢到页面开头）。
// 一次只开一个面板的设置栏，所以记在模块里一份就够。

let opener: HTMLElement | null = null

/**
 * 记下现在拿着焦点的元素。点的是菜单里的一项时菜单马上会拆掉，记它没用，改记打开这个菜单的按钮（菜单弹层的 aria-labelledby 指着它）；
 * 右键菜单、图例双击这类找不到入口按钮的，不记（关闭时焦点落回面板本身）。
 */
export function rememberOpener(): void {
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || active === document.body) {
    opener = null
    return
  }
  const menu = active.closest('[role="menu"]')
  if (menu) {
    const owner = menu.getAttribute('aria-labelledby')
    const trigger = owner ? document.getElementById(owner) : null
    opener = trigger instanceof HTMLElement ? trigger : null
    return
  }
  opener = active
}

/** 关闭设置栏后：入口还在页面上就把焦点还给它，不在了（菜单、被换掉的按钮）落到 fallback。 */
export function restoreOpener(fallback: HTMLElement | null): void {
  const target = opener?.isConnected ? opener : fallback
  opener = null
  target?.focus({ preventScroll: true })
}

/** 面板上下文里 openSettings / toggleSettings 的实现：记下入口，再发 settings 动作（跟 Agent 同一条通道）。 */
export function settingsOpeners(
  dispatch: (action: PanelAction) => ActionResult,
): Pick<PanelContext, 'openSettings' | 'toggleSettings'> {
  return {
    openSettings: (target) => {
      rememberOpener()
      dispatch({ type: 'settings', target: target ?? '' })
    },
    toggleSettings: (target) => {
      rememberOpener()
      dispatch({ type: 'settings', target: target ?? '', toggle: true })
    },
  }
}
