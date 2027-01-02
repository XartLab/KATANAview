// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#4055）：自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 同一种画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 空头仓位：上面一条线是止损，下面大框是目标、箭头朝下。 */
export const ShortPosition = createLucideIcon('short-position', [
  ['path', { d: 'M3 4h18', key: 'short-position-0' }],
  ['rect', { x: 3, y: 9, width: 18, height: 12, rx: 2, key: 'short-position-1' }],
  ['path', { d: 'M12 12v6', key: 'short-position-2' }],
  ['path', { d: 'm9 15 3 3 3-3', key: 'short-position-3' }],
])
