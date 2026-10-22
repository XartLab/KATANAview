// SPDX-License-Identifier: AGPL-3.0-only
// 导航按钮「悬停」显示方式里，指针以外的两种「人在图上」：手指碰过、键盘焦点在图上。指针在不在图上由 chart-view 自己的 pointerenter / leave 管。
//
// 触屏没有悬停：手指按下时显示，抬起后再留 TOUCH_HOLD_MS 才淡出，给人时间找到并点一下按钮。TradingView 的帮助中心
// （2026-10-17 读自 How to configure your Supercharts）只写了导航按钮「悬停」时出现，没写触屏怎么处理，3 秒是我们定的（待核对）。
// 键盘：焦点落在图根元素里面（比如已经 Tab 到了按钮上），或落在包着图的那个可聚焦元素上，且是键盘引起的（:focus-visible；鼠标 / 手指点出来的焦点不算），
// 按钮就显示，焦点离开就淡出。

/** 手指抬起后导航按钮还留多久（毫秒）。 */
export const TOUCH_HOLD_MS = 3000

export type Engagement = {
  /** 手指刚碰过或键盘焦点在图上。 */
  active(): boolean
  dispose(): void
}

export function trackEngagement(root: HTMLElement, onChange: () => void): Engagement {
  let touching = false
  let focused = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const change = (next: { touching?: boolean; focused?: boolean }) => {
    const before = touching || focused
    touching = next.touching ?? touching
    focused = next.focused ?? focused
    if (before !== (touching || focused)) onChange()
  }
  const hold = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') return
    clearTimeout(timer)
    timer = undefined
    change({ touching: true })
  }
  const release = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') return
    clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      change({ touching: false })
    }, TOUCH_HOLD_MS)
  }
  // 只认键盘引起的焦点（:focus-visible）：点了按钮，按钮也拿到焦点，但那不是「人在图上」的证据，不然点一下它就再也不收起。
  const holdsFocus = (element: EventTarget | null) =>
    element instanceof HTMLElement &&
    (root.contains(element) || element.contains(root)) &&
    element.matches(':focus-visible')
  const focusIn = (event: FocusEvent) => change({ focused: holdsFocus(event.target) })
  // 焦点是移走还是移到图里别的元素上，由紧跟着的 focusin 再定。
  const focusOut = () => change({ focused: false })

  root.addEventListener('pointerdown', hold)
  root.addEventListener('pointerup', release)
  root.addEventListener('pointercancel', release)
  document.addEventListener('focusin', focusIn)
  document.addEventListener('focusout', focusOut)
  return {
    active: () => touching || focused,
    dispose() {
      clearTimeout(timer)
      root.removeEventListener('pointerdown', hold)
      root.removeEventListener('pointerup', release)
      root.removeEventListener('pointercancel', release)
      document.removeEventListener('focusin', focusIn)
      document.removeEventListener('focusout', focusOut)
    },
  }
}
