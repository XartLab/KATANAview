import type { TextTier } from '../../styles/type-scale'

/**
 * 画布上的字（#372）：字号取字号表的档（--text-档-size），字体取字体角色（--font-角色），都是从元素上算出来的 CSS 变量，
 * 画布代码里不写字面的字号与字体族。字号表在 design/tokens.json 的 type.scale，生成的变量在 tokens.css。
 */
export type CanvasFontRole = 'sans' | 'mono'

const FALLBACK_FAMILY: Record<CanvasFontRole, string> = { sans: 'sans-serif', mono: 'monospace' }

export function canvasFont(element: Element, tier: TextTier, role: CanvasFontRole): string {
  const style = getComputedStyle(element)
  const size = style.getPropertyValue(`--text-${tier}-size`).trim()
  const family = style.getPropertyValue(`--font-${role}`).trim() || FALLBACK_FAMILY[role]
  return `${size || '12px'} ${family}`
}
