// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useContext } from 'react'

// 对话框关上以后焦点回到打开它的控件（#471，WCAG 2.4.3）。打开的那一刻记下是谁点的（activeOpener），
// 宿主用 FocusReturnContext 把「取回它」的函数递给下面的对话框，ConsoleDialog 与自己搭 Dialog 的品种搜索、指标库用 useFinalFocus 接上。
// 做法跟图表设置栏一致（panels/kit/settings/settings-opener.ts）：入口还在页面上就还给它，不在了交回 Radix 的默认（回到打开前拿着焦点的元素）。

/**
 * 现在该记下的「入口」：拿着焦点的元素；点的是菜单项时菜单马上拆掉，改记打开这个菜单的按钮。
 * 找按钮的两条路：菜单弹层的 aria-labelledby 指着它；弹层自己带了 aria-label 时（@katana-ui/react 的菜单此时去掉 aria-labelledby，
 * 不然它压过 aria-label），按钮的 aria-controls 指着弹层（Radix 的触发器开着时写 aria-controls = 弹层的 id）。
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

/** 关闭后焦点去哪：元素 = 去那里；false = 哪也不去（焦点留给调用方自己放）；true、null、undefined = 交给 Radix 的默认（回到打开前拿着焦点的元素）。 */
export type FinalFocus = () => HTMLElement | boolean | null | undefined

/** 入口还连着就回到它，否则交给默认（true）。 */
export function useFinalFocus(): () => HTMLElement | boolean {
  const opener = useContext(FocusReturnContext)
  return () => {
    const target = opener()
    return target?.isConnected ? target : true
  }
}

/** 把 FinalFocus 接成 Radix Dialog.Content 的 onCloseAutoFocus（原来是 Base UI 的 finalFocus）。 */
export function closeAutoFocus(finalFocus: FinalFocus): (event: Event) => void {
  return (event) => {
    const target = finalFocus()
    if (target === false) event.preventDefault()
    else if (target instanceof HTMLElement && target.isConnected) {
      event.preventDefault()
      target.focus()
    }
  }
}
