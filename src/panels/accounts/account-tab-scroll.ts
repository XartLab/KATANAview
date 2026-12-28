// SPDX-License-Identifier: AGPL-3.0-only
// KatanaUI 保留页签的焦点和方向键行为，只滚动账户栏，不带动外围工作区。
export function accountTabScroll(bar: HTMLDivElement | null) {
  const list = bar?.querySelector<HTMLElement>('[role="tablist"]')
  if (!list) return
  const edges = () => {
    list.toggleAttribute('data-more-left', list.scrollLeft > 0)
    list.toggleAttribute('data-more-right', Math.ceil(list.scrollLeft + list.clientWidth) < list.scrollWidth)
  }
  const reveal = () => {
    const active = list.querySelector('[aria-selected="true"]')
    if (active) {
      const tab = active.getBoundingClientRect()
      const rail = list.getBoundingClientRect()
      if (tab.left < rail.left) list.scrollLeft += tab.left - rail.left
      else if (tab.right > rail.right) list.scrollLeft += tab.right - rail.right
    }
    edges()
  }
  const wheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.shiftKey || event.deltaX || !event.deltaY || !event.cancelable) return
    const unit = event.deltaMode === 1 ? list.clientHeight : event.deltaMode === 2 ? list.clientWidth : 1
    const before = list.scrollLeft
    list.scrollLeft += event.deltaY * unit
    if (list.scrollLeft !== before) event.preventDefault()
  }
  const resize = new ResizeObserver(reveal)
  resize.observe(list)
  const selection = new MutationObserver(reveal)
  selection.observe(list, { subtree: true, attributeFilter: ['aria-selected'], childList: true })
  list.addEventListener('scroll', edges)
  list.addEventListener('wheel', wheel, { passive: false })
  reveal()
  return () => {
    resize.disconnect()
    selection.disconnect()
    list.removeEventListener('scroll', edges)
    list.removeEventListener('wheel', wheel)
  }
}
