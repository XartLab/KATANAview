// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect, useRef, useState } from 'react'
import { headFitsOneRow } from './pane-tabs'

// 格子头部要不要分两行（#2357）：页签加工具一行放得下就一行，放不下才把工具落到第二行（规则见 pane-tabs.ts 的 headFitsOneRow）。
// 量三样：页签各自排开的总宽（PaneTabs 里看不见的影子 [data-ghost]）、工具全摆出来的宽（PanelToolbar 写在工具条上的 data-natural）、
// 头部里能给这两样的宽（头部宽，扣掉右边的关闭、标记和右内边距）。三个数都不跟现在是一行还是两行有关，所以不会来回切。
// 工具条换了位置（头部里 ↔ 第二行）会重新挂载，data-natural 重新写出，数不变。

export function useStackedHead(enabled: boolean) {
  const head = useRef<HTMLDivElement>(null)
  const [stacked, setStacked] = useState(false)

  const measure = () => {
    const box = head.current
    const header = box?.querySelector<HTMLElement>('.kc-panel-header')
    if (!box || !header) return
    const ghosts = Array.from(box.querySelectorAll<HTMLElement>('[data-ghost]'))
    const tabs = ghosts.reduce((sum, ghost) => sum + ghost.offsetWidth, 0)
    const tools = Number(box.querySelector<HTMLElement>('[data-natural]')?.dataset.natural ?? 0)
    // 头部的直接子元素里，页签条、工具条、（读屏用的）标题之外的都占着右边：关闭、试穿与 Agent 标记。gap 与右内边距也扣掉。
    const others = Array.from(header.children).filter(
      (child) =>
        child instanceof HTMLElement &&
        !child.matches('.kc-pane-tabrow, .k-toolbar, h2') &&
        !child.querySelector('.k-toolbar'),
    )
    const gap = parseFloat(getComputedStyle(header).columnGap) || 0
    const right = parseFloat(getComputedStyle(header).paddingRight) || 0
    const taken = others.reduce((sum, child) => sum + (child as HTMLElement).offsetWidth + gap, 0)
    const next = !headFitsOneRow(tabs, tools, header.clientWidth - right - taken - gap)
    setStacked((prev) => (prev === next ? prev : next))
  }
  const latest = useRef(measure)
  useLayoutEffect(() => {
    latest.current = measure
    if (enabled) measure()
  })
  useLayoutEffect(() => {
    const box = head.current
    if (!enabled || !box) return
    const run = () => latest.current()
    const resize = new ResizeObserver(run)
    resize.observe(box)
    // 工具条量完宽度、工具变宽变窄（行情块有了数据）时更新 data-natural；ResizeObserver 看不到属性变化。
    const mutation = new MutationObserver(run)
    mutation.observe(box, { subtree: true, attributes: true, attributeFilter: ['data-natural'] })
    document.fonts?.addEventListener?.('loadingdone', run)
    return () => {
      resize.disconnect()
      mutation.disconnect()
      document.fonts?.removeEventListener?.('loadingdone', run)
    }
  }, [enabled])

  return { head, stacked: enabled && stacked }
}
