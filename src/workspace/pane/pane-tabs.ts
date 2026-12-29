// SPDX-License-Identifier: AGPL-3.0-only
// 格子头部标签（#2138 前在底部）的键盘操作，照 WAI-ARIA APG 的 Tabs 模式（自动激活：焦点到哪个标签就切到哪个）和它对可删除标签的建议：
// 左右箭头循环切换，Home / End 到头尾，Delete 关掉当前标签。

export type TabKeyAction = { type: 'select'; index: number } | { type: 'close'; index: number }

export function tabKeyAction(key: string, index: number, count: number): TabKeyAction | null {
  switch (key) {
    case 'ArrowRight':
      return { type: 'select', index: (index + 1) % count }
    case 'ArrowLeft':
      return { type: 'select', index: (index - 1 + count) % count }
    case 'Home':
      return { type: 'select', index: 0 }
    case 'End':
      return { type: 'select', index: count - 1 }
    case 'Delete':
      return { type: 'close', index }
    default:
      return null
  }
}

/**
 * 拖标签时指针落在标签条的哪条缝上：返回 0…mids.length，n 表示插在第 n 个标签前面（mids.length 是末尾）。
 * 指针越过某个标签的中线，就算过了它。照 VS Code、Chrome 的标签条：落点是缝，不是某个标签。
 */
export function tabInsertGap(mids: readonly number[], x: number): number {
  return mids.filter((mid) => x > mid).length
}

/**
 * 把第 from 个标签放进第 gap 条缝（缝按移动前的标签数）之后，它排第几：同一条标签条里它自己先被拿走，
 * 缝在它后面的要少数一个。给 movePanel 的 index 用（同格调次序时 index 是调完以后的位置）。
 */
export const tabIndexAfterMove = (from: number, gap: number): number => (gap > from ? gap - 1 : gap)

/**
 * 页签一行放不下时哪些留在条上（#2357）：widths 是各页签自然宽度（按格子里的次序），available 是条上给页签的宽度，moreWidth 是「…」按钮的宽度。
 * 返回留在条上的页签序号（升序）：全放得下就全留；否则尽量多放前面的、给「…」留出位置；当前页签始终可见——它在被收起的一段里时换掉最后一个可见的。至少留一个。
 * 规则与实现取自 XartLab/KatanaUI 的 `visibleTabs`（packages/react/src/blocks/workspace-tabs/workspace-tabs-model.ts，MIT，2026-11-27 读；
 * 版权与许可见 THIRD_PARTY_NOTICES.md）。没有直接用包里的：`@katana-ui/react` 的入口不导出 `visibleTabs`；它导出的 `PanelTabs` 接不上格子外壳：
 * - 拖放只在本栏里（HTML5 drag），格子间拖动走 pane-drag.ts 的指针拖动，按页签的 data-index 认；
 * - 页签画不了自定义内容与属性：没有 id、aria-controls、aria-posinset/setsize、中键关闭、右键切换；
 * - 提醒灯只有 live / stale / error 三种、每种一句固定的读屏名字，格子的灯按事件写字（#2291）；
 * - 工具条在它自己的栏里，格子的工具条与关闭按钮在 PanelFrameHeader 上。
 * 这几处补进 KatanaUI 后换成 `PanelTabs`，删掉这里的实现。
 */
export function fitPaneTabs(
  widths: readonly number[],
  activeIndex: number,
  available: number,
  moreWidth: number,
): number[] {
  const all = widths.map((_, index) => index)
  const sum = (indices: readonly number[]) => indices.reduce((total, index) => total + widths[index]!, 0)
  if (sum(all) <= available) return all
  const room = available - moreWidth
  let count = 0
  while (count < widths.length && sum(all.slice(0, count + 1)) <= room) count++
  count = Math.max(count, 1)
  if (activeIndex < count) return all.slice(0, count)
  let head = all.slice(0, count - 1)
  while (head.length > 0 && sum([...head, activeIndex]) > room) head = head.slice(0, -1)
  return [...head, activeIndex]
}

/**
 * 标签条上只画了一部分页签（其余收进「…」）时，把条上第 gap 条缝换算成格子里的缝：shown 是条上各页签在格子里的序号。
 * 缝在某个可见页签前，就是那个页签前；在最后一个可见页签后，就是它后面（被收起的页签排在更后面，插在它们前面）。
 */
export function paneTabGap(shown: readonly number[], gap: number): number {
  if (shown.length === 0) return 0
  return gap < shown.length ? shown[gap] : shown[shown.length - 1] + 1
}

/**
 * 拖页签落在条上第 gap 条缝，松手后它在落下那一格里排第几。同格拖动时，紧挨着自己两边的缝就是原位：条上只画了一部分页签时，
 * 它后面那条缝换算过去会落到收起的页签之后，指针没越过别的页签中线，次序就变了（#2365 审查）。
 */
export function tabDropIndex(shown: readonly number[], gap: number, from: number, samePane: boolean): number {
  const at = shown.indexOf(from)
  if (samePane && at >= 0 && (gap === at || gap === at + 1)) return from
  const slot = paneTabGap(shown, gap)
  return samePane ? tabIndexAfterMove(from, slot) : slot
}

/** 页签条与工具条之间留的缝（px）：与 KatanaUI PanelTabs 同一个数（它的注释：不留的话，剩余宽度落在这条缝里时一行判放不下、两行判放得下，来回切）。 */
const HEAD_GAP = 12

/**
 * 页签加工具放不放得下标题栏的一行（#2357）：放得下就同一行（跟只有一个面板时一样，不多占一行，#2138），放不下才把工具落到第二行。
 * 两个宽度都是自然宽度（页签各自排开的总宽、工具全摆出来的总宽），跟现在排成一行还是两行无关，所以结果只随可用宽度变，不会来回跳；
 * available 是标题栏里给这两样的宽度（扣掉右边的关闭等）。没有工具（toolsWidth 为 0）永远一行。
 * 规则取自 KatanaUI PanelTabs 的 fit（packages/react/src/blocks/panel-tabs/panel-tabs.tsx，MIT，2026-11-27 读）。
 */
export function headFitsOneRow(tabsWidth: number, toolsWidth: number, available: number): boolean {
  return toolsWidth === 0 || tabsWidth + toolsWidth + HEAD_GAP <= available
}
