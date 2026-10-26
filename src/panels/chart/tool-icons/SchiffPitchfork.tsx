// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** Schiff 干草叉：支点挪到左下角，叉柄斜着接到中线。 */
export const SchiffPitchfork = createLucideIcon('schiff-pitchfork', [
  ['path', { d: 'M3 21l7-9', key: 'schiff-pitchfork-0' }],
  ['path', { d: 'M10 12h11', key: 'schiff-pitchfork-1' }],
  ['path', { d: 'M10 5v14', key: 'schiff-pitchfork-2' }],
  ['path', { d: 'M10 5h11', key: 'schiff-pitchfork-3' }],
  ['path', { d: 'M10 19h11', key: 'schiff-pitchfork-4' }],
])
