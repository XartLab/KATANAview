// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 内部干草叉：干草叉里面再加两根内齿。 */
export const InsidePitchfork = createLucideIcon('inside-pitchfork', [
  ['path', { d: 'M3 12h18', key: 'inside-pitchfork-0' }],
  ['path', { d: 'M10 5v14', key: 'inside-pitchfork-1' }],
  ['path', { d: 'M10 5h11', key: 'inside-pitchfork-2' }],
  ['path', { d: 'M10 19h11', key: 'inside-pitchfork-3' }],
  ['path', { d: 'M15 8.5h6', key: 'inside-pitchfork-4' }],
  ['path', { d: 'M15 15.5h6', key: 'inside-pitchfork-5' }],
])
