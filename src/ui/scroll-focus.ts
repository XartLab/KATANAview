// SPDX-License-Identifier: AGPL-3.0-only

const TABBABLE =
  'button:enabled, a[href], input:enabled, select:enabled, textarea:enabled, [tabindex]:not([tabindex="-1"])'

/** 滚得动、里面又没有能聚焦的东西：键盘只能靠聚焦容器本身来滚。 */
export function needsScrollFocus(el: HTMLElement): boolean {
  const style = getComputedStyle(el)
  const scrolls = (overflow: string, content: number, room: number) =>
    /auto|scroll/.test(overflow) && content > room + 1
  if (
    !scrolls(style.overflowY, el.scrollHeight, el.clientHeight) &&
    !scrolls(style.overflowX, el.scrollWidth, el.clientWidth)
  )
    return false
  return ![...el.querySelectorAll<HTMLElement>(TABBABLE)].some((child) => child.checkVisibility())
}

/** 滚动容器的 ref：只在需要时给它一个 Tab 停靠，内容或尺寸变了重新量。 */
export function scrollFocus(el: HTMLElement | null) {
  if (!el) return
  const update = () => {
    if (needsScrollFocus(el)) el.tabIndex = 0
    else el.removeAttribute('tabindex')
  }
  const resize = new ResizeObserver(update)
  const watch = () => {
    resize.disconnect()
    for (const node of [el, ...el.children]) resize.observe(node)
    update()
  }
  // 不看属性：自己写的 tabindex 不会把自己叫醒。
  const content = new MutationObserver(watch)
  content.observe(el, { childList: true, subtree: true, characterData: true })
  watch()
  return () => {
    resize.disconnect()
    content.disconnect()
  }
}
