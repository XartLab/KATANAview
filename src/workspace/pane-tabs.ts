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
