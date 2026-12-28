// SPDX-License-Identifier: AGPL-3.0-only
import { toHexColor } from './css-color'

// 画在画布上的文字要选一个对底色够清楚的颜色（#473，WCAG 1.4.3：10px 以上的正文 ≥ 4.5:1）。DOM 里的文字靠 CSS 变量保证，
// 画布上的文字压在随数据变色的色条上，底色是算出来的，所以要在画的时候按底色选字色。
// 对比度与相对亮度的公式照 WCAG 2.1 的定义（https://www.w3.org/TR/WCAG21/#dfn-contrast-ratio，2026-10-23 读）。

export type Rgb = readonly [number, number, number]

/** AA 对正文的要求。 */
export const AA = 4.5

const WHITE: Rgb = [255, 255, 255]
const BLACK: Rgb = [0, 0, 0]

/** 认 #rgb、#rrggbb 与 rgb() / rgba()（半透明的部分忽略，调用方先用 blend 叠好）；认不出来的返回 null。 */
export function parseColor(color: string): Rgb | null {
  const text = color.trim()
  if (text.startsWith('#')) {
    const hex = text.slice(1)
    const full =
      hex.length === 3
        ? hex
            .split('')
            .map((c) => c + c)
            .join('')
        : hex
    if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(full)) return null
    const value = Number.parseInt(full.slice(0, 6), 16)
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
  }
  const parts = /^rgba?\(([^)]+)\)$/i.exec(text)?.[1]?.split(/[\s,/]+/)
  if (!parts || parts.length < 3) return null
  const [r, g, b] = parts.slice(0, 3).map(Number)
  return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? [r!, g!, b!] : null
}

export function luminance([r, g, b]: Rgb): number {
  const channel = (value: number) => {
    const unit = value / 255
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** top 以 alpha 的不透明度叠在不透明的 below 上。 */
export function blend(top: Rgb, alpha: number, below: Rgb): Rgb {
  return [0, 1, 2].map((i) => top[i]! * alpha + below[i]! * (1 - alpha)) as unknown as Rgb
}

// 取整后再量：画出来的是整数通道。
const mix = (from: Rgb, to: Rgb, t: number): Rgb => blend(to, t, from).map(Math.round) as unknown as Rgb
const css = ([r, g, b]: Rgb) => `rgb(${r}, ${g}, ${b})`
const worst = (ink: Rgb, backdrops: readonly Rgb[]) => Math.min(...backdrops.map((backdrop) => contrast(ink, backdrop)))

/** 纯白与纯黑里对 ink 对比更高的那个（描边用）。 */
export const opposite = (ink: Rgb): Rgb => (contrast(ink, WHITE) >= contrast(ink, BLACK) ? WHITE : BLACK)

/**
 * 给文字选颜色：preferred 在每个底色上都 ≥ 4.5:1 就原样用；否则把 preferred 往纯白或纯黑的方向调，取离它最近的、
 * 在每个底色上都够的那一档（尽量保留涨跌、买卖的色相）。底色之间一亮一暗（色条只盖住字的一部分）时白与黑都不行，返回 null。
 * 底色只有一个时必有解：纯白与纯黑里总有一个 ≥ 4.58:1。
 */
export function legibleInk(preferred: string, backdrops: readonly Rgb[]): string | null {
  const ink = parseColor(preferred)
  if (!ink || backdrops.length === 0) return preferred
  if (worst(ink, backdrops) >= AA) return preferred
  let best: { t: number; color: Rgb } | null = null
  for (const target of [WHITE, BLACK]) {
    for (let t = 0.05; t <= 1.0001; t += 0.05) {
      const color = mix(ink, target, t)
      if (worst(color, backdrops) >= AA) {
        if (!best || t < best.t) best = { t, color }
        break
      }
    }
  }
  return best ? css(best.color) : null
}

/**
 * 轴上、色块上的标签字（字压在另一种底色上，#2991）：preferred 在这块底色上 ≥ 4.5:1 就用它，否则换成纯黑或纯白里更清楚的那个。
 * layers 是从下往上叠出这块底色的几层（面板底、标签底），半透明的照叠成不透明的再量；画布认不出的颜色算不了，preferred 原样给。
 */
export function labelInk(element: Element | undefined, preferred: string, ...layers: string[]): string {
  if (!element) return preferred
  const doc = element.ownerDocument
  let background = getComputedStyle(element).colorScheme === 'light' ? '#ffffff' : '#000000'
  for (const layer of layers) background = toHexColor(doc, layer, background) ?? background
  const ink = toHexColor(doc, preferred, background)
  const [fg, bg] = [ink && parseColor(ink), parseColor(background)!]
  if (!fg) return preferred
  return contrast(fg, bg) >= AA ? ink! : css(opposite(bg))
}
