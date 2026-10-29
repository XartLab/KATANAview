// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 平行通道：两条平行的斜线，中间一条虚的中线。 */
export const ParallelChannel = createLucideIcon('parallel-channel', [
  ['path', { d: 'M3 14 14 3', key: 'parallel-channel-0' }],
  ['path', { d: 'M10 21 21 10', key: 'parallel-channel-1' }],
  ['path', { d: 'M6 18l1.5-1.5', key: 'parallel-channel-2' }],
  ['path', { d: 'M11.25 12.75l1.5-1.5', key: 'parallel-channel-3' }],
  ['path', { d: 'M16.5 7.5 18 6', key: 'parallel-channel-4' }],
])
