// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 江恩扇形：从左下角放出五条角度不同的线。 */
export const GannFan = createLucideIcon('gann-fan', [
  ['path', { d: 'M3 21 21 3', key: 'gann-fan-0' }],
  ['path', { d: 'M3 21 12 3', key: 'gann-fan-1' }],
  ['path', { d: 'M3 21 21 12', key: 'gann-fan-2' }],
  ['path', { d: 'M3 21 6 3', key: 'gann-fan-3' }],
  ['path', { d: 'M3 21 21 18', key: 'gann-fan-4' }],
])
