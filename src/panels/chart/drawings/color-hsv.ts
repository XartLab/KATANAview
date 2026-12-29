// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/ColorPanel.tsx，取自 28b5ede（2026-10-22）。
// 颜色面板自定义取色用的 HSV 与十六进制互转（h 0-360，s、v 0-1），算法照抄。

import { hexToRgb } from '@katanaview/chart'

export function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const [r8, g8, b8] = hexToRgb(hex)
  const r = r8 / 255
  const g = g8 / 255
  const b = b8 / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  if (d > 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6)
    else if (max === g) h = 60 * ((b - r) / d + 2)
    else h = 60 * ((r - g) / d + 4)
  }
  if (h < 0) h += 360
  return { h, s: max === 0 ? 0 : d / max, v: max }
}

export function hsvToHex(h: number, s: number, v: number): string {
  const hue = Number.isFinite(h) ? ((h % 360) + 360) % 360 : 0
  const sat = Number.isFinite(s) ? Math.min(1, Math.max(0, s)) : 0
  const val = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0
  const c = val * sat
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
  const m = val - c
  const [r, g, b] =
    hue < 60
      ? [c, x, 0]
      : hue < 120
        ? [x, c, 0]
        : hue < 180
          ? [0, c, x]
          : hue < 240
            ? [0, x, c]
            : hue < 300
              ? [x, 0, c]
              : [c, 0, x]
  const to = (n: number) =>
    Math.min(255, Math.max(0, Math.round((n + m) * 255)))
      .toString(16)
      .padStart(2, '0')
  return ('#' + to(r) + to(g) + to(b)).toUpperCase()
}
