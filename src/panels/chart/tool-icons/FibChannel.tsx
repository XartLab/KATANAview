// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 斐波那契通道：四条平行斜线，间距越来越宽。 */
export const FibChannel = createLucideIcon('fib-channel', [
  ['path', { d: 'M3 7 7 3', key: 'fib-channel-0' }],
  ['path', { d: 'M3 12 12 3', key: 'fib-channel-1' }],
  ['path', { d: 'M3 20 20 3', key: 'fib-channel-2' }],
  ['path', { d: 'M10 21 21 10', key: 'fib-channel-3' }],
])
