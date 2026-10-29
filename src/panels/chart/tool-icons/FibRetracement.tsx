// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 斐波那契回撤：四条不等距的水平档位，一条斜线贯穿。 */
export const FibRetracement = createLucideIcon('fib-retracement', [
  ['path', { d: 'M3 4h18', key: 'fib-retracement-0' }],
  ['path', { d: 'M3 10h18', key: 'fib-retracement-1' }],
  ['path', { d: 'M3 14h18', key: 'fib-retracement-2' }],
  ['path', { d: 'M3 20h18', key: 'fib-retracement-3' }],
  ['path', { d: 'M5 20 19 4', key: 'fib-retracement-4' }],
])
