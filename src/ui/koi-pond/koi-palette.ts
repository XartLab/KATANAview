// SPDX-License-Identifier: AGPL-3.0-only
import type { Palette, Rgb } from './vendor/renderer'

// 锦鲤池的配色全部取主题 token（Console 与 Graphite 各一套，docs/design/themes.md）：鱼身白取 ink-100，鳍取 ink-200，
// 红斑与金鲤的渐变从 signal-red / signal-orange / signal-amber 按线性插值（sRGB 分量直接混合）与按比例压暗推出，水取 ink-100，
// 阴影与眼取 bg-000，背景取 bg-100。不新增 token（要新增改 @katana-ui/tokens 的 tokens.json，留给以后）。
// 上游的深色调色板（DARK_PALETTE）是写死的 RGB 数值，这里没有沿用；浅色那套没有对应的主题，没搬。

/** 调色板用到的 token，取值都是 sRGB。 */
export interface PondTokens {
  bg000: Rgb
  bg100: Rgb
  ink100: Rgb
  ink200: Rgb
  ink300: Rgb
  red: Rgb
  orange: Rgb
  amber: Rgb
}

/** token 缺失（样式表没加载）时的中性灰，只让画面不崩，不是主题色。 */
const MISSING: Rgb = [128, 128, 128]

const mix = (a: Rgb, b: Rgb, k: number): Rgb => [
  Math.round(a[0] + (b[0] - a[0]) * k),
  Math.round(a[1] + (b[1] - a[1]) * k),
  Math.round(a[2] + (b[2] - a[2]) * k),
]
/** 往黑压暗：保留饱和度，不像向 bg-000 插值那样发灰。 */
const dim = (c: Rgb, k: number): Rgb => [Math.round(c[0] * k), Math.round(c[1] * k), Math.round(c[2] * k)]
const copy = (c: Rgb): Rgb => [c[0], c[1], c[2]]

/** 解析 `#rgb`、`#rrggbb`、`rgb(r, g, b)` / `rgba(...)`；认不出来返回 null。 */
export function parseColor(text: string): Rgb | null {
  const value = text.trim().toLowerCase()
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(value)
  if (short)
    return [parseInt(short[1] + short[1], 16), parseInt(short[2] + short[2], 16), parseInt(short[3] + short[3], 16)]
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})(?:[0-9a-f]{2})?$/.exec(value)
  if (long) return [parseInt(long[1], 16), parseInt(long[2], 16), parseInt(long[3], 16)]
  const fn = /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/.exec(value)
  if (fn) return [Math.round(+fn[1]), Math.round(+fn[2]), Math.round(+fn[3])]
  return null
}

/**
 * 用 token 推出整套调色板。`white`、`red`、`black` 必须是互不相同的数组对象：渲染器按引用认斑纹。
 * 数值（alpha、depthFloor、tile、ink、shadowAlpha）是上游深色调色板的取值，画法的一部分，不是颜色。
 */
export function paletteFrom(t: PondTokens): Palette {
  return {
    bg: copy(t.bg100),
    white: copy(t.ink100),
    red: copy(t.orange),
    black: mix(t.bg100, t.ink300, 0.5),
    // 乌鲤：墨黑。比池底（bg-100）和黑斑（bg-100 与 ink-300 对半）都暗得多，但比池底亮一点点，不然在深色池里只剩字符、看不出身子。
    karasu: mix(t.bg100, t.ink300, 0.38),
    fin: copy(t.ink200),
    eye: copy(t.bg000),
    water: copy(t.ink100),
    pellet: copy(t.amber),
    shadow: copy(t.bg000),
    shadowAlpha: 0.55,
    alpha: 0.8,
    depthFloor: 0.4,
    tile: [0.68, 0.98],
    // 红斑：暗处深红，背脊朱红，受光处橙到琥珀。
    hi: [
      dim(t.red, 0.42),
      dim(t.red, 0.72),
      mix(t.red, t.orange, 0.6),
      copy(t.orange),
      mix(t.orange, t.amber, 0.5),
      copy(t.amber),
    ],
    ink: 0.42,
    // 金鲤：琥珀金从暗处的深金到受光处接近白的亮金。
    gold: [
      dim(t.amber, 0.36),
      dim(t.amber, 0.58),
      dim(t.amber, 0.8),
      copy(t.amber),
      mix(t.amber, t.ink100, 0.3),
      mix(t.amber, t.ink100, 0.6),
    ],
  }
}

/** 从 `element` 看到的 CSS 变量读出当前主题的调色板；换主题后再调一次。 */
export function readPalette(element: Element): Palette {
  const style = getComputedStyle(element)
  const token = (name: string) => parseColor(style.getPropertyValue(name)) ?? MISSING
  return paletteFrom({
    bg000: token('--bg-000'),
    bg100: token('--bg-100'),
    ink100: token('--ink-100'),
    ink200: token('--ink-200'),
    ink300: token('--ink-300'),
    red: token('--signal-red'),
    orange: token('--signal-orange'),
    amber: token('--signal-amber'),
  })
}
