// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 弧：一段向上拱的弧，两头落在同一条水平上。 */
export const Arc = createLucideIcon('arc', [['path', { d: 'M4 19a8 10 0 0 1 16 0', key: 'arc-0' }]])
