// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 锚定成交量分布：从底下锚点竖起的轴上伸出几根长短不一的横柱。 */
export const AnchoredVolumeProfile = createLucideIcon('anchored-volume-profile', [
  ['circle', { cx: 4, cy: 19, r: 2, key: 'anchored-volume-profile-0' }],
  ['path', { d: 'M4 3v14', key: 'anchored-volume-profile-1' }],
  ['path', { d: 'M4 5h9', key: 'anchored-volume-profile-2' }],
  ['path', { d: 'M4 9h15', key: 'anchored-volume-profile-3' }],
  ['path', { d: 'M4 13h7', key: 'anchored-volume-profile-4' }],
])
