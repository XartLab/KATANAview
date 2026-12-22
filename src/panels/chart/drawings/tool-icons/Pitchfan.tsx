// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 干草叉扇形：从左边的支点放出三条线，右边一根竖线截住。 */
export const Pitchfan = createLucideIcon('pitchfan', [
  ['path', { d: 'M3 12 21 4', key: 'pitchfan-0' }],
  ['path', { d: 'M3 12h18', key: 'pitchfan-1' }],
  ['path', { d: 'M3 12 21 20', key: 'pitchfan-2' }],
  ['path', { d: 'M17 4v16', key: 'pitchfan-3' }],
])
