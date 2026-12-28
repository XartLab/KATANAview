// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 头肩形态：中间高、两边低的三个峰，下面一条颈线。 */
export const HeadAndShoulders = createLucideIcon('head-and-shoulders', [
  ['path', { d: 'M2 17 5 10l3 5 4-11 4 11 3-5 3 7', key: 'head-and-shoulders-0' }],
  ['path', { d: 'M3 15h18', key: 'head-and-shoulders-1' }],
])
