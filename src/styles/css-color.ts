// SPDX-License-Identifier: AGPL-3.0-only
// 主题色读出来可能是任何 CSS 写法（扩展配色允许 #fff、rgb()、oklch()、颜色名，ADR 0055），而按通道算对比度、混色的代码和桌面外壳的协议只认 #rrggbb：
// 读色的地方先过这里，交给浏览器的画布换算。

/** 换成不透明的 #rrggbb，半透明的叠在 under 上；浏览器认不出的、空串是 null。 */
export function toHexColor(doc: Document, color: string, under = '#000000'): string | null {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color
  if (color === '') return null
  const ctx = doc.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  // 画布对认不出的颜色不报错、保持上一个 fillStyle：从两个不同的起点各设一次，结果不同就是没认出来。
  const read = (start: string) => {
    ctx.fillStyle = start
    ctx.fillStyle = color
    return ctx.fillStyle
  }
  if (read('#000000') !== read('#ffffff')) return null
  ctx.fillStyle = under
  ctx.fillRect(0, 0, 1, 1)
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 1, 1)
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
  return `#${[r, g, b].map((c) => c!.toString(16).padStart(2, '0')).join('')}`
}
