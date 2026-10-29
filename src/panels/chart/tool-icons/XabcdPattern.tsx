// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** XABCD 形态：X-A-B-C-D 五点折线，X-B、B-D 连成两个三角。 */
export const XabcdPattern = createLucideIcon('xabcd-pattern', [
  ['path', { d: 'M3 18 7 6l5 9 5-10 4 12', key: 'xabcd-pattern-0' }],
  ['path', { d: 'M3 18 12 15', key: 'xabcd-pattern-1' }],
  ['path', { d: 'M12 15 21 17', key: 'xabcd-pattern-2' }],
])
