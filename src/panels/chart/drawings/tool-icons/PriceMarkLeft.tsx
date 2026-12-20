// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 左侧价格签：一条横线，左端接一个朝左的价签。 */
export const PriceMarkLeft = createLucideIcon('price-mark-left', [
  ['path', { d: 'M21 12H11', key: 'price-mark-left-0' }],
  ['path', { d: 'M11 8H6l-3 4 3 4h5z', key: 'price-mark-left-1' }],
])
