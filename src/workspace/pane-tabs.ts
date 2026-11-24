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
