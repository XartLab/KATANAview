// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 箭头标记：一个斜向右上的粗空心箭头。 */
export const ArrowMarker = createLucideIcon('arrow-marker', [
  ['path', { d: 'M12 3 4 11h5v10h6V11h5z', transform: 'rotate(45 12 12)', key: 'arrow-marker-0' }],
])
