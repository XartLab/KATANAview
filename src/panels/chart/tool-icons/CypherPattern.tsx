// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** Cypher 形态：五点折线，C 点冲得比 A 高，D 落回最低，X-D 连线收住。 */
export const CypherPattern = createLucideIcon('cypher-pattern', [
  ['path', { d: 'M3 15 8 7l3 6 4-10 6 18', key: 'cypher-pattern-0' }],
  ['path', { d: 'M3 15 21 21', key: 'cypher-pattern-1' }],
])
