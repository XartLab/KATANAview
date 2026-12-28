// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 搬自 lightweight-charts-drawing（Copyright (c) 2026 deepentropy，MIT 许可，全文见包的 NOTICE）src/core/color.ts，
// 取自 0291d9c（2026-10-22）。
/*
 * Colour helpers (moved from OpenTrader ColorPanel): a colour is a hex
 * (opacity 100) or an rgba() string; opacity in percent.
 */

export function hexToRgb(hex: string): [number, number, number] {
  const m = hex.replace('#', '')
  const n =
    m.length === 3
      ? m
          .split('')
          .map((c) => c + c)
          .join('')
      : m
  return [parseInt(n.slice(0, 2), 16), parseInt(n.slice(2, 4), 16), parseInt(n.slice(4, 6), 16)]
}

const clampByte = (x: number) => (Number.isFinite(x) ? Math.min(255, Math.max(0, Math.round(x))) : 0)

export function parseColor(v: string): { hex: string; opacity: number } {
  if (/^rgba?\(/.test(v)) {
    const m = v.match(/[\d.]+/g)
    if (m && m.length >= 3) {
      const hex =
        '#' +
        m
          .slice(0, 3)
          .map((x) => clampByte(Number(x)).toString(16).padStart(2, '0'))
          .join('')
      const rawOpacity = m[3] != null ? Number(m[3]) * 100 : 100
      const opacity = Number.isFinite(rawOpacity) ? Math.min(100, Math.max(0, Math.round(rawOpacity))) : 100
      return { hex: hex.toUpperCase(), opacity }
    }
  }
  return { hex: (v || '#000000').toUpperCase(), opacity: 100 }
}

export function applyOpacity(hex: string, opacity: number): string {
  const pct = Number.isFinite(opacity) ? Math.min(100, Math.max(0, opacity)) : 100
  if (pct >= 100) return hex
  const [r, g, b] = hexToRgb(hex)
  return `rgba(${r}, ${g}, ${b}, ${(pct / 100).toFixed(2)})`
}

/** TV colorFromBackground: black text on a light label (grey value
 *  0.199·R + 0.687·G + 0.114·B ≥ 150), white otherwise. */
export function textOnColor(bg: string): string {
  let r = 0,
    g = 0,
    b = 0
  const m6 = bg.match(/^#([0-9a-f]{6})/i)
  const m3 = !m6 ? bg.match(/^#([0-9a-f]{3})(?:[0-9a-f])?$/i) : null
  if (m6) {
    const n = parseInt(m6[1], 16)
    r = n >> 16
    g = (n >> 8) & 255
    b = n & 255
  } else if (m3) {
    r = parseInt(m3[1][0] + m3[1][0], 16)
    g = parseInt(m3[1][1] + m3[1][1], 16)
    b = parseInt(m3[1][2] + m3[1][2], 16)
  } else {
    const c = bg.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i)
    if (c) {
      r = clampByte(+c[1])
      g = clampByte(+c[2])
      b = clampByte(+c[3])
    }
  }
  return 0.199 * r + 0.687 * g + 0.114 * b >= 150 ? '#000000' : '#ffffff'
}
