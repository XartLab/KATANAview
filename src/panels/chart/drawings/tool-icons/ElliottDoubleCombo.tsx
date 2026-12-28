// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 艾略特双重组合浪：W-X-Y 两段修正连在一起往下走。 */
export const ElliottDoubleCombo = createLucideIcon('elliott-double-combo', [
  ['path', { d: 'M3 4 7 12l3-3 4 8 3-4 4 7', key: 'elliott-double-combo-0' }],
])
