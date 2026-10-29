// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 江恩方格：方框里两条对角线与横竖中线。 */
export const GannSquare = createLucideIcon('gann-square', [
  ['rect', { x: 3, y: 3, width: 18, height: 18, rx: 1, key: 'gann-square-0' }],
  ['path', { d: 'M3 3l18 18', key: 'gann-square-1' }],
  ['path', { d: 'M21 3 3 21', key: 'gann-square-2' }],
  ['path', { d: 'M12 3v18', key: 'gann-square-3' }],
  ['path', { d: 'M3 12h18', key: 'gann-square-4' }],
])
