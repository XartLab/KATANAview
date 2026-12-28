// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 斐波那契扩展：左边一段折线，右边四条水平档位。 */
export const FibExtension = createLucideIcon('fib-extension', [
  ['path', { d: 'M3 19 7 9l4 6', key: 'fib-extension-0' }],
  ['path', { d: 'M13 4h8', key: 'fib-extension-1' }],
  ['path', { d: 'M13 9h8', key: 'fib-extension-2' }],
  ['path', { d: 'M13 15h8', key: 'fib-extension-3' }],
  ['path', { d: 'M13 20h8', key: 'fib-extension-4' }],
])
