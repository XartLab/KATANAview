// SPDX-License-Identifier: AGPL-3.0-only
import { currentRendering } from '../../../styles/appearance'
import type { TextTier } from '../../../styles/type-scale'

/**
 * 画布上的字（#372）：字号取字号表的档（--text-档-size），字体取字体角色（--font-角色），都是从元素上算出来的 CSS 变量，
 * 画布代码里不写字面的字号与字体族。字号表在 @katana-ui/tokens 的 tokens.json 的 type.scale，生成的变量在 tokens.css。
 */
export type CanvasFontRole = 'sans' | 'mono'

const FALLBACK_FAMILY: Record<CanvasFontRole, string> = { sans: 'sans-serif', mono: 'monospace' }

/** size 是档名时读字号表；是数字时是用户在设置里调的字号（磁带、Bid/Ask、所有价格），只取字体角色。 */
export function canvasFont(element: Element, size: TextTier | number, role: CanvasFontRole): string {
  const style = getComputedStyle(element)
  const family = style.getPropertyValue(`--font-${role}`).trim() || FALLBACK_FAMILY[role]
  // 用户按面板调的字号也乘「设置 › 渲染」的全局缩放；档名的字号在 CSS 变量里已经乘过。
  if (typeof size === 'number') return `${Math.round(size * currentRendering().textScale)}px ${family}`
  return `${style.getPropertyValue(`--text-${size}-size`).trim() || '12px'} ${family}`
}
