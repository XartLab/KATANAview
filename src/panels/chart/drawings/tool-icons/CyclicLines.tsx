// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 循环线：四条等距的竖线。 */
export const CyclicLines = createLucideIcon('cyclic-lines', [
  ['path', { d: 'M3 4v16', key: 'cyclic-lines-0' }],
  ['path', { d: 'M9 4v16', key: 'cyclic-lines-1' }],
  ['path', { d: 'M15 4v16', key: 'cyclic-lines-2' }],
  ['path', { d: 'M21 4v16', key: 'cyclic-lines-3' }],
])
