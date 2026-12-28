// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 艾略特修正浪：A-B-C 三段往下的折线。 */
export const ElliottCorrection = createLucideIcon('elliott-correction', [
  ['path', { d: 'M3 4 9 16l5-7 7 11', key: 'elliott-correction-0' }],
])
