// SPDX-License-Identifier: AGPL-3.0-only
import { labelColors } from '../render/canvas'
import type { ChartColors, CrosshairMode } from '../model/types'

// 绘图区里的鼠标指针（照 TradingView 的 Cursors，2026-10-10 读自帮助中心 "Drawing tools available on TradingView"）：
// Cross 是十字线；Dot 跟十字线类似，那一页没写样子；Arrow 是 "The classic arrow without a crosshair"，即系统箭头。
// 圆点用 CSS 的图片指针（SVG，不画在画布上）：指针本身就是点，没有画布晚一帧的拖尾；颜色取十字线价格标签的底与字，
// 随主题走，点带一圈底色细边，落在亮的、暗的 K 线上都看得见。

/** 圆点指针：直径与细边宽（CSS 像素）。图片是 SIZE × SIZE，热点在正中。 */
const DOT = { diameter: 7, ring: 1.5, size: 11 }

const dotCache = new Map<string, string>()

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const attr = (value: string) => value.replace(/[&<>"]/g, (char) => ESCAPES[char])

/** 圆点指针的 CSS 值；图片拿不到时退回箭头。 */
export function dotCursor(colors: Pick<ChartColors, 'crosshairLabel' | 'crosshairLabelText'>): string {
  const label = labelColors(colors)
  const key = `${label.text}|${label.background}`
  let cursor = dotCache.get(key)
  if (!cursor) {
    const { diameter, ring, size } = DOT
    const middle = size / 2
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
      `<circle cx="${middle}" cy="${middle}" r="${diameter / 2}" fill="${attr(label.text)}" ` +
      `stroke="${attr(label.background)}" stroke-width="${ring}"/></svg>`
    const hotspot = Math.floor(middle)
    cursor = `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hotspot} ${hotspot}, default`
    // 换主题会换颜色，缓存只留最近的几种。
    if (dotCache.size >= 8) dotCache.clear()
    dotCache.set(key, cursor)
  }
  return cursor
}

/**
 * 橡皮擦指针：SVG 图片指针（同圆点的做法），16 × 16，热点在左下角的擦头。图形是我们自己画的斜放橡皮，深色描边加浅色填充，
 * 亮、暗底上都看得见；图片拿不到时退回手形。绘图层在可擦的绘图上不给指针，沿用这一个。
 */
const ERASER_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">' +
  '<path d="M9.5 1.5 14.5 6.5 7 14H3.5L1.5 12Z" fill="#f2f2f2" stroke="#1a1a1a" stroke-width="1.2" stroke-linejoin="round"/>' +
  '<path d="M5 6 10 11" stroke="#1a1a1a" stroke-width="1.2"/></svg>'
export const ERASER_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(ERASER_SVG)}") 2 13, pointer`

/** 鼠标在绘图区里时的指针样式。 */
export function paneCursor(mode: CrosshairMode, colors: Pick<ChartColors, 'crosshairLabel' | 'crosshairLabelText'>) {
  if (mode === 'hidden') return 'default'
  if (mode === 'dot') return dotCursor(colors)
  if (mode === 'eraser') return ERASER_CURSOR
  return 'crosshair'
}
