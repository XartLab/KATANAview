// SPDX-License-Identifier: AGPL-3.0-only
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
  const key = `${colors.crosshairLabelText}|${colors.crosshairLabel}`
  let cursor = dotCache.get(key)
  if (!cursor) {
    const { diameter, ring, size } = DOT
    const middle = size / 2
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
      `<circle cx="${middle}" cy="${middle}" r="${diameter / 2}" fill="${attr(colors.crosshairLabelText)}" ` +
      `stroke="${attr(colors.crosshairLabel)}" stroke-width="${ring}"/></svg>`
    const hotspot = Math.floor(middle)
    cursor = `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hotspot} ${hotspot}, default`
    // 换主题会换颜色，缓存只留最近的几种。
    if (dotCache.size >= 8) dotCache.clear()
    dotCache.set(key, cursor)
  }
  return cursor
}

/** 鼠标在绘图区里时的指针样式。 */
export function paneCursor(mode: CrosshairMode, colors: Pick<ChartColors, 'crosshairLabel' | 'crosshairLabelText'>) {
  if (mode === 'hidden') return 'default'
  if (mode === 'dot') return dotCursor(colors)
  return 'crosshair'
}
