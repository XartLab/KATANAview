// SPDX-License-Identifier: AGPL-3.0-only
// 顶栏按实际放不放得下收按钮 (#3310)：不按屏宽断点，译文长短、固定了几个面板都算在内。
// 菜单、工作区、交易锁、待确认队列、急停永远留着；别的从右往左一个个收，放得下就停。

const OPTIONAL =
  ':scope > button:not(.kc-menu-trigger, .kc-trade-lock, .kc-pending-queue), :scope > nav.kc-pinned-tools'
/** 当前工作区标签至少露出这么宽才算看得见。 */
const MIN_TAB = 72

function fits(bar: HTMLElement): boolean {
  const strip = bar.querySelector<HTMLElement>(':scope > .kc-workspaces')
  const tab = strip?.querySelector<HTMLElement>('.kc-tab-shell.active')
  if (strip && tab && strip.clientWidth < Math.min(tab.offsetWidth, MIN_TAB)) return false
  const stop = bar.querySelector<HTMLElement>(':scope > .kc-estop')
  return !stop || stop.getBoundingClientRect().right <= bar.getBoundingClientRect().right
}

function fit(bar: HTMLElement) {
  const optional = [...bar.querySelectorAll<HTMLElement>(OPTIONAL)]
  for (const item of optional) item.removeAttribute('data-fit-hidden')
  while (optional.length && !fits(bar)) optional.pop()!.setAttribute('data-fit-hidden', '')
}

/** 顶栏的 ref：宽度、内容、文字一变就重新收放。 */
export function fitTopbar(bar: HTMLElement | null) {
  if (!bar) return
  const run = () => fit(bar)
  const resize = new ResizeObserver(run)
  resize.observe(bar)
  // 只看增删和文字：自己改的是属性，不会转圈
  const mutation = new MutationObserver(run)
  mutation.observe(bar, { childList: true, subtree: true, characterData: true })
  void document.fonts?.ready.then(run)
  run()
  return () => {
    resize.disconnect()
    mutation.disconnect()
  }
}
