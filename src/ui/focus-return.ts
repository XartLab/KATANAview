// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useContext } from 'react'

// 对话框关上以后焦点回到打开它的控件（#471，WCAG 2.4.3）。打开的那一刻记下是谁点的（activeOpener），
// 宿主用 FocusReturnContext 把「取回它」的函数递给下面的对话框，ConsoleDialog 与自己搭 Dialog 的品种搜索、指标库用 useFinalFocus 接上。
// 做法跟图表设置栏一致（panels/kit/settings-opener.ts）：入口还在页面上就还给它，不在了交回 Base UI 的默认。

/**
 * 现在该记下的「入口」：拿着焦点的元素；点的是菜单项时菜单马上拆掉，改记打开这个菜单的按钮。
 * 找按钮的两条路：菜单弹层的 aria-labelledby 指着它；弹层自己带了 aria-label（Base UI 就不再写 aria-labelledby）时，
 * 按钮的 aria-controls 指着弹层（2026-11-09 在 Base UI 1.9.0 上实测：⋮ 菜单的弹层有 aria-label、没有 aria-labelledby，按钮开着时 aria-controls 指弹层的 id）。
 * 找不到入口就是 null。
 */
export function activeOpener(): HTMLElement | null {
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || active === document.body) return null
  const menu = active.closest('[role="menu"]')
  if (!menu) return active
  const owner = menu.getAttribute('aria-labelledby')
  const trigger =
    (owner ? document.getElementById(owner) : null) ??
    (menu.id ? document.querySelector(`[aria-controls~="${CSS.escape(menu.id)}"]`) : null)
  return trigger instanceof HTMLElement ? trigger : null
}

export const FocusReturnContext = createContext<() => HTMLElement | null>(() => null)

/** 给 Dialog.Popup 的 finalFocus：入口还连着就回到它，否则用 Base UI 的默认（true）。 */
export function useFinalFocus(): () => HTMLElement | boolean {
  const opener = useContext(FocusReturnContext)
  return () => {
    const target = opener()
    return target?.isConnected ? target : true
  }
}
