// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#4055）：自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 同一种画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 多头仓位：上面大框是目标、箭头朝上，下面一条线是止损。 */
export const LongPosition = createLucideIcon('long-position', [
  ['rect', { x: 3, y: 3, width: 18, height: 12, rx: 2, key: 'long-position-0' }],
  ['path', { d: 'M12 12V6', key: 'long-position-1' }],
  ['path', { d: 'm9 9 3-3 3 3', key: 'long-position-2' }],
  ['path', { d: 'M3 20h18', key: 'long-position-3' }],
])
