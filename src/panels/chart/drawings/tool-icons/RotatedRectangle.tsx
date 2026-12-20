// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 旋转矩形：斜放的矩形。 */
export const RotatedRectangle = createLucideIcon('rotated-rectangle', [
  ['path', { d: 'M3 10 14 3l7 11-11 7z', key: 'rotated-rectangle-0' }],
])
