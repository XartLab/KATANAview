// SPDX-License-Identifier: AGPL-3.0-only
// pnpm verify look 的纯逻辑：颜色解析与对比度、设计系统调色板、数字列判断、汇总。页面里量的原始数据（look-page.mjs）在这里算成指标，单测直接测。
// 对比度公式：WCAG 2.x 的相对亮度与对比度（https://www.w3.org/TR/WCAG21/#dfn-contrast-ratio，2026-11-21 读）；
// 不用 axe：仓库没有 axe-core 依赖，任务规定不加新依赖，所以这里自己按同一公式算，结果与 axe 的 color-contrast 规则同口径但不是它（报告里标明）。
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { ROOT } from './common.mjs'

/** 颜色串 → { r, g, b, a }；认 #rgb、#rrggbb、#rrggbbaa、rgb()/rgba()（逗号或空格写法）、color(srgb …)（Chrome 对 color-mix 的算出值）、transparent；认不出返回 null。 */
export function parseColor(text) {
  const value = String(text).trim().toLowerCase()
  if (value === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }
  const hex = /^#([0-9a-f]{3,8})$/.exec(value)
  if (hex) {
    const h = hex[1]
    if (h.length === 3 || h.length === 4) {
      const [r, g, b, a = 255] = h.split('').map((c) => parseInt(c + c, 16))
      return { r, g, b, a: a / 255 }
    }
    if (h.length === 6 || h.length === 8)
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
        a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
      }
    return null
  }
  const srgb = /^color\(srgb ([^)]+)\)$/.exec(value)
  if (srgb) {
    const parts = srgb[1]
      .split(/[\s/]+/)
      .filter(Boolean)
      .map(Number)
    if (parts.length < 3 || parts.some(Number.isNaN)) return null
    return { r: parts[0] * 255, g: parts[1] * 255, b: parts[2] * 255, a: parts[3] ?? 1 }
  }
  const fn = /^rgba?\(([^)]+)\)$/.exec(value)
  if (!fn) return null
  const parts = fn[1]
    .split(/[\s,/]+/)
    .filter(Boolean)
    .map(Number)
  if (parts.length < 3 || parts.slice(0, 3).some(Number.isNaN)) return null
  return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 }
}

/** top 叠在 bottom 上（bottom 不透明）。 */
export const over = (top, bottom) => ({
  r: top.r * top.a + bottom.r * (1 - top.a),
  g: top.g * top.a + bottom.g * (1 - top.a),
  b: top.b * top.a + bottom.b * (1 - top.a),
  a: 1,
})

const channel = (c) => {
  const s = c / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}
const luminance = ({ r, g, b }) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)

export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** 文字实际的底色：背景链（从元素往祖先，只含有颜色的）从最外层往里叠，最底下垫页面的黑（页面是深色，没有不透明祖先时的兜底）。 */
export function effectiveBackground(chain) {
  let color = { r: 0, g: 0, b: 0, a: 1 }
  for (const text of [...chain].reverse()) {
    const parsed = parseColor(text)
    if (parsed && parsed.a > 0) color = over(parsed, color)
  }
  return color
}

/** WCAG：大字（≥24px，或 ≥18.66px 且粗体 ≥700）要 3:1，其余 4.5:1。 */
export const requiredContrast = (fontSizePx, weight) =>
  fontSizePx >= 24 || (fontSizePx >= 18.66 && weight >= 700) ? 3 : 4.5

/** 一条「文字样式」组（页面里按 颜色|背景链|字号|字重 去重后的计数）→ 对比度结果。 */
export function checkContrast(groups) {
  const checked = groups.map((group) => {
    const parsed = parseColor(group.color)
    // 祖先上的 opacity 叠在文字色的透明度上（页签里「灰得几乎看不见」的字多半是这样淡的）。
    const fg = parsed && { ...parsed, a: parsed.a * (group.opacity ?? 1) }
    const bg = effectiveBackground(group.bgChain)
    const solid = fg ? (fg.a < 1 ? over(fg, bg) : fg) : null
    const ratio = solid ? contrastRatio(solid, bg) : null
    const need = requiredContrast(group.fontSize, group.weight)
    return {
      ...group,
      ratio: ratio === null ? null : Math.round(ratio * 100) / 100,
      need,
      pass: ratio === null ? true : ratio >= need,
    }
  })
  const total = checked.reduce((sum, group) => sum + group.count, 0)
  const failing = checked.filter((group) => !group.pass)
  return {
    checked: total,
    failing: failing.reduce((sum, group) => sum + group.count, 0),
    worst: failing
      .sort((a, b) => a.ratio - b.ratio)
      .slice(0, 10)
      .map(({ ratio, need, count, sample, tile, color, fontSize }) => ({
        ratio,
        need,
        count,
        sample,
        tile,
        color,
        fontSize,
      })),
  }
}

/** 设计系统的颜色集合（"r,g,b" 串，不看透明度）：tokens.json 三个主题的值（解开 {引用}）并上 tokens.css 里写的所有颜色（A 股涨跌色等覆盖块）。宽松：同一个主题里不该出现的别的主题的色算「在系统内」。 */
export function paletteFromTokens(json, css) {
  const byName = new Map(json.color.tokens.map((token) => [token.name, token.value]))
  const resolve = (value, theme, depth = 0) => {
    const ref = /^\{([\w-]+)\}$/.exec(value)
    if (!ref || depth > 8) return value
    const next = byName.get(ref[1])?.[theme]
    return next === undefined ? value : resolve(next, theme, depth + 1)
  }
  const colors = new Set()
  const add = (text) => {
    const parsed = typeof text === 'string' ? parseColor(text) : null
    if (parsed) colors.add(`${Math.round(parsed.r)},${Math.round(parsed.g)},${Math.round(parsed.b)}`)
  }
  for (const token of json.color.tokens)
    for (const [theme, value] of Object.entries(token.value)) add(resolve(value, theme))
  for (const match of css.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]+\)/g)) add(match[0])
  return colors
}

export function loadPalette() {
  const require = createRequire(join(ROOT, 'package.json'))
  const json = JSON.parse(readFileSync(require.resolve('@katana-ui/tokens/tokens.json'), 'utf8'))
  const css = readFileSync(require.resolve('@katana-ui/tokens/tokens.css'), 'utf8')
  return paletteFromTokens(json, css)
}

/** 页面量到的颜色（串 → 用到的地方）里，不在调色板里的。纯灰与纯白纯黑不算豁免：调色板里没有的灰就是系统外。透明的不算。 */
export function offSystemColors(used, palette) {
  const out = []
  for (const [text, info] of Object.entries(used)) {
    const parsed = parseColor(text)
    if (!parsed || parsed.a === 0) continue
    if (!palette.has(`${Math.round(parsed.r)},${Math.round(parsed.g)},${Math.round(parsed.b)}`))
      out.push({ color: text, ...info })
  }
  return out.sort((a, b) => b.count - a.count)
}

const NUMERIC = /^[+\-−]?[\d,]+(\.\d+)?(%|[万亿KMBT])?$/
/** 数字列：非空非破折号的格子里 ≥70% 是数字写法。 */
export function numericColumn(cells) {
  const real = cells.filter((cell) => cell.text !== '' && cell.text !== '—')
  return real.length > 0 && real.filter((cell) => NUMERIC.test(cell.text)).length / real.length >= 0.7
}

/** 小数位数：123.45 → 2；12% → 0；1,234.5M → 1。 */
export const decimalPlaces = (text) => /\.(\d+)/.exec(text)?.[1].length ?? 0

/** 一列的对齐与小数位判断。cells：[{ text, align }]，align 是页面算出的 'right' | 'left' | 'center'。 */
export function judgeColumn(header, cells) {
  const real = cells.filter((cell) => cell.text !== '' && cell.text !== '—' && NUMERIC.test(cell.text))
  const places = [...new Set(real.map((cell) => decimalPlaces(cell.text)))].sort((a, b) => a - b)
  return {
    header,
    numericCells: real.length,
    rightAligned: real.every((cell) => cell.align === 'right'),
    decimalPlaces: places,
    decimalsConsistent: places.length <= 1,
  }
}

export const median = (values) => {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** 空白占比：tile 按 cell 像素的格子切，被文字（或图）盖到的算占用。rects 是相对 tile 左上角的 [x, y, w, h]。 */
export function whitespaceRatio(width, height, rects, cell = 8) {
  const cols = Math.max(1, Math.ceil(width / cell))
  const rows = Math.max(1, Math.ceil(height / cell))
  const used = new Uint8Array(cols * rows)
  for (const [x, y, w, h] of rects) {
    const c0 = Math.max(0, Math.floor(x / cell))
    const c1 = Math.min(cols - 1, Math.ceil((x + w) / cell) - 1)
    const r0 = Math.max(0, Math.floor(y / cell))
    const r1 = Math.min(rows - 1, Math.ceil((y + h) / cell) - 1)
    for (let r = r0; r <= r1; r += 1) for (let c = c0; c <= c1; c += 1) used[r * cols + c] = 1
  }
  const filled = used.reduce((sum, flag) => sum + flag, 0)
  return Math.round((1 - filled / (cols * rows)) * 1000) / 1000
}
