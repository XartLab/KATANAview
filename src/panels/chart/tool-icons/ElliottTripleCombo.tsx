// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 艾略特三重组合浪：W-X-Y-X-Z 横着来回摆的长折线。 */
export const ElliottTripleCombo = createLucideIcon('elliott-triple-combo', [
  ['path', { d: 'M2 6 5 15l3-6 3 8 3-7 3 8 3-6 2 7', key: 'elliott-triple-combo-0' }],
])
