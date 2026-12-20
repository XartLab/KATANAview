// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 修正 Schiff 干草叉：支点在左下，先平走一段再斜着接到中线。 */
export const ModifiedSchiffPitchfork = createLucideIcon('modified-schiff-pitchfork', [
  ['path', { d: 'M3 19h3l4-7', key: 'modified-schiff-pitchfork-0' }],
  ['path', { d: 'M10 12h11', key: 'modified-schiff-pitchfork-1' }],
  ['path', { d: 'M10 5v14', key: 'modified-schiff-pitchfork-2' }],
  ['path', { d: 'M10 5h11', key: 'modified-schiff-pitchfork-3' }],
  ['path', { d: 'M10 19h11', key: 'modified-schiff-pitchfork-4' }],
])
