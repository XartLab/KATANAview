// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 搬自 lightweight-charts-drawing（Copyright (c) 2026 deepentropy，MIT 许可，全文见包的 NOTICE）src/core/kinds/arrow-mark.ts，
// 取自 0291d9c（2026-10-22）。
/*
 * Arrow mark text box (TV line-tool-arrow-mark text renderer, module
 * 501042 + TextRenderer 385034), shared by the renderer and the hit test.
 * 左 / 右两种是上 / 下的镜像（TV 帮助中心合称 Arrow marks；本地无其源码，镜像为推定）：
 * 文字框在箭身一侧、与箭尖隔 20px，纵向以锚点居中。
 * Box = the widest line + 2 · padding (fs / 3), rounded up to an even width;
 * height = lines · ceil(fs) + 2 · padding; centred on the point, its top 20px
 * below an up arrow, its bottom 20px above a down arrow. TV hit-tests the
 * text inside this box.
 */
import type { Drawing } from '../types'
import type { Pt } from '../shared'

let ctx: CanvasRenderingContext2D | null = null
function textWidth(text: string, font: string): number {
  if (!ctx) ctx = document.createElement('canvas').getContext('2d')
  if (!ctx) return text.length * 8
  ctx.font = font
  return ctx.measureText(text).width
}

export type ArrowMarkDir = 'up' | 'down' | 'left' | 'right'

export function arrowMarkDir(kind: Drawing['kind']): ArrowMarkDir | null {
  switch (kind) {
    case 'arrow-mark-up':
      return 'up'
    case 'arrow-mark-down':
      return 'down'
    case 'arrow-mark-left':
      return 'left'
    case 'arrow-mark-right':
      return 'right'
    default:
      return null
  }
}

export type ArrowMarkTextBox = {
  left: number
  top: number
  width: number
  height: number
  lines: string[]
  lineH: number
  pad: number
}

export function arrowMarkTextBox(d: Drawing, c: Pt): ArrowMarkTextBox | null {
  const text = d.text ?? ''
  const dir = arrowMarkDir(d.kind)
  if (text === '' || !dir) return null
  const s = d.style
  const fs = s.fontSize ?? 14
  const pad = fs / 3
  const lineH = Math.ceil(fs)
  const lines = text.split('\n')
  const font = `${s.italic ? 'italic ' : ''}${s.bold ? 'bold ' : ''}${fs}px ${getComputedStyle(document.body).fontFamily}`
  let width = Math.round(Math.max(...lines.map((l) => textWidth(l, font))) + 2 * pad)
  if (width % 2) width += 1
  const height = lines.length * lineH + 2 * pad
  if (dir === 'left') return { left: c.x + 20, top: c.y - height / 2, width, height, lines, lineH, pad }
  if (dir === 'right') return { left: c.x - 20 - width, top: c.y - height / 2, width, height, lines, lineH, pad }
  const top = dir === 'up' ? c.y + 20 : c.y - 20 - height
  return { left: c.x - width / 2, top, width, height, lines, lineH, pad }
}
