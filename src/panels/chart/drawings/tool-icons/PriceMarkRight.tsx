// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 右侧价格签：一条横线，右端接一个朝右的价签。 */
export const PriceMarkRight = createLucideIcon('price-mark-right', [
  ['path', { d: 'M3 12h10', key: 'price-mark-right-0' }],
  ['path', { d: 'M13 8h5l3 4-3 4h-5z', key: 'price-mark-right-1' }],
])
