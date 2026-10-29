// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 不相交通道：两条不平行、往右张开的线。 */
export const DisjointChannel = createLucideIcon('disjoint-channel', [
  ['path', { d: 'M3 9 21 3', key: 'disjoint-channel-0' }],
  ['path', { d: 'M3 15 21 21', key: 'disjoint-channel-1' }],
])
