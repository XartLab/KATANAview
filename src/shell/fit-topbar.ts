// SPDX-License-Identifier: AGPL-3.0-only
// 顶栏按实际放不放得下收按钮 (#3310)：不按屏宽断点，译文长短、固定了几个面板都算在内。
// 菜单、工作区、交易锁、待确认队列、急停永远留着；别的从右往左一个个收，放得下就停。

// 按 DOM 顺序从后往前收，所以工作区的「+」最后才收（应用菜单的「工作区」里也能新建）
const OPTIONAL =
  ':scope > .kc-workspaces > .kc-tab-add, :scope > button:not(.kc-menu-trigger, .kc-trade-lock, .kc-pending-queue), :scope > nav.kc-pinned-tools'
/** 当前工作区标签至少露出这么宽才算看得见。 */
const MIN_TAB = 72
/** 图表工具条搬进顶栏时至少留这么宽：品种、周期、图型、指标要直接看得见。 */
const MIN_TOOLS = 480

function fits(bar: HTMLElement): boolean {
  // 量标签真正露出来的滚动区：外层 .kc-workspaces 还含着「+」按钮
  const strip = bar.querySelector<HTMLElement>(':scope > .kc-workspaces > .kc-workspace-strip')
  const tab = strip?.querySelector<HTMLElement>('.kc-tab-shell.active')
  if (strip && tab && strip.clientWidth < Math.min(tab.offsetWidth, MIN_TAB)) return false
  const tools = bar.querySelector<HTMLElement>(':scope > .kc-topbar-tools:not(:empty)')
  if (tools && tools.clientWidth < MIN_TOOLS) return false
  const stop = bar.querySelector<HTMLElement>(':scope > .kc-estop')
  return !stop || stop.getBoundingClientRect().right <= bar.getBoundingClientRect().right
}

function fit(bar: HTMLElement) {
  // 图表工具条在顶栏时「+」和连接状态也留着：收起固定面板、看盘这些就够了
  const lifted = !!bar.querySelector(':scope > .kc-topbar-tools:not(:empty)')
  const optional = [...bar.querySelectorAll<HTMLElement>(OPTIONAL)].filter(
    (item) => !lifted || !item.matches('.kc-tab-add, .kc-service-status'),
  )
  for (const item of bar.querySelectorAll<HTMLElement>(OPTIONAL)) item.removeAttribute('data-fit-hidden')
  while (optional.length && !fits(bar)) optional.pop()!.setAttribute('data-fit-hidden', '')
  // 还放不下（最窄屏又来了待确认）：待确认按钮只留图标，读屏仍读得到字
  bar.removeAttribute('data-fit-compact')
  if (!fits(bar)) bar.setAttribute('data-fit-compact', '')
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
