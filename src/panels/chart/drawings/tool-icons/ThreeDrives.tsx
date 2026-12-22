// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 三驱动形态：一路抬高的三个峰，最后回落一段。 */
export const ThreeDrives = createLucideIcon('three-drives', [
  ['path', { d: 'M3 21 6 14l2 3 4-7 2 3 4-9 3 5', key: 'three-drives-0' }],
])
