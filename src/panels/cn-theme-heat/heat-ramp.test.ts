// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vite-plus/test'
import { AA, contrast, parseColor, type Rgb } from '../kit/paint/legible-ink'

// 题材升温退潮的热度色阶（#3145 评审：「颜色敢给」「亮格上用深字」）：cn-theme-heat.css 把件的五档灰换成 --signal-blue 与 --bg-100 按百分比混的顺序色阶，
// 前三档用 --ink-100 写字，后两档用 --bg-000（paper 主题用白）。这里读 CSS 里的百分比、用 @katana-ui/tokens 的 tokens.json 里每个主题的真颜色，
// 逐档算格子底色与格内字的对比度 ≥ 4.5:1，并查色阶从深到亮单调（相邻两档的亮度差不为零）。

type Token = { name: string; value: Record<string, string> }
const require = createRequire(import.meta.url)
const tokens = (
  JSON.parse(readFileSync(require.resolve('@katana-ui/tokens/tokens.json'), 'utf8')) as { color: { tokens: Token[] } }
).color.tokens
const value = (name: string, theme: string): string => {
  const raw = tokens.find((token) => token.name === name)!.value[theme]!
  const ref = /^\{(.+)\}$/.exec(raw)
  return ref ? value(ref[1]!, theme) : raw
}
const rgb = (name: string, theme: string): Rgb => parseColor(value(name, theme))!
const css = readFileSync(new URL('../../styles/cn-theme-heat.css', import.meta.url), 'utf8')

/** CSS 里五档的蓝色占比（--theme-heat-4 直接是 --signal-blue，即 100%）。 */
function shares(): number[] {
  return [0, 1, 2, 3, 4].map((level) => {
    const line = new RegExp(`--theme-heat-${level}: ([^;]+);`).exec(css)![1]!
    if (line.trim() === 'var(--signal-blue)') return 1
    return Number(/var\(--signal-blue\) (\d+)%, var\(--bg-100\)/.exec(line)![1]) / 100
  })
}
const mix = (a: Rgb, b: Rgb, share: number): Rgb => [0, 1, 2].map((i) => a[i]! * share + b[i]! * (1 - share)) as never
const lum = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b

const THEMES = Object.keys(tokens.find((token) => token.name === 'bg-100')!.value)

describe('热度色阶', () => {
  it('CSS 里读得到五档，从少到多蓝色占比递增', () => {
    const list = shares()
    expect(list).toHaveLength(5)
    for (let i = 1; i < list.length; i += 1) expect(list[i]!).toBeGreaterThan(list[i - 1]!)
  })

  it.each(THEMES)('%s：每档格内字对比度 ≥ 4.5:1，档与档的亮度分得开', (theme) => {
    const bg = rgb('bg-100', theme)
    const blue = rgb('signal-blue', theme)
    const high = theme === 'paper' ? ([255, 255, 255] as Rgb) : rgb('bg-000', theme)
    const cells = shares().map((share) => mix(blue, bg, share))
    cells.forEach((cell, level) => {
      const ink = level < 3 ? rgb('ink-100', theme) : high
      expect(contrast(ink, cell), `第 ${level} 档`).toBeGreaterThanOrEqual(AA)
    })
    for (let i = 1; i < cells.length; i += 1) expect(Math.abs(lum(cells[i]!) - lum(cells[i - 1]!))).toBeGreaterThan(4)
  })

  it('paper 主题的亮格换白字，CSS 里写着', () => {
    expect(css).toMatch(
      /:root\[data-theme='paper'\] \.kc-cth-plot \.k-theme-heat \{\s*--kc-cth-ink-high: var\(--k-color-white\);/,
    )
  })
})
