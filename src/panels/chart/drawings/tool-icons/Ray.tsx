// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 射线：起点一个圆点，线从它往一边一直延伸到格子边上。 */
export const Ray = createLucideIcon('ray', [
  ['circle', { cx: 5, cy: 19, r: 2, key: 'ray-0' }],
  ['path', { d: 'M6.5 17.5 21 3', key: 'ray-1' }],
])
