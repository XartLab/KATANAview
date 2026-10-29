// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 干草叉：中线从支点水平出去，竖的叉柄连着上下两根平行的叉齿。 */
export const Pitchfork = createLucideIcon('pitchfork', [
  ['path', { d: 'M3 12h18', key: 'pitchfork-0' }],
  ['path', { d: 'M10 5v14', key: 'pitchfork-1' }],
  ['path', { d: 'M10 5h11', key: 'pitchfork-2' }],
  ['path', { d: 'M10 19h11', key: 'pitchfork-3' }],
])
