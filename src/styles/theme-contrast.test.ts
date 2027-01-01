// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vite-plus/test'

type Token = { name: string; value: Record<string, string> }
const tokens = (
  JSON.parse(readFileSync(createRequire(import.meta.url).resolve('@katana-ui/tokens/tokens.json'), 'utf8')) as {
    color: { tokens: Token[] }
  }
).color.tokens

const resolveHex = (name: string, theme: string): string => {
  const raw = tokens.find((token) => token.name === name)!.value[theme]!
  const ref = /^\{(.+)\}$/.exec(raw)
  return ref ? resolveHex(ref[1]!, theme) : raw
}

const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
]

const mixSrgb = (a: [number, number, number], pct: number, b: [number, number, number]): [number, number, number] => {
  const p = pct / 100
  return [a[0] * p + b[0] * (1 - p), a[1] * p + b[1] * (1 - p), a[2] * p + b[2] * (1 - p)]
}

const luminance = ([r, g, b]: [number, number, number]) => {
  const lin = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

const contrast = (a: [number, number, number], b: [number, number, number]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

describe('跨主题颜色变量层对比度（#3739 RC-16 及同源低对比度）', () => {
  it('graphite.css 在颜色变量层提高 --ink-400（含 --k-content-tertiary-foreground），在 Graphite 与 Paper 各面板底色上均 ≥ 3:1', () => {
    const css = readFileSync(new URL('./graphite.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const match =
      /:root:is\(\[data-theme='graphite'\],\s*\[data-theme='paper'\]\)\s*\{[^}]*--ink-400:\s*color-mix\(in srgb,\s*var\(--ink-300\)\s*(\d+(?:\.\d+)?)%,\s*var\(--bg-100\)\)/.exec(
        css,
      )
    expect(match).not.toBeNull()
    const pct = Number(match![1])
    for (const theme of ['graphite', 'paper'] as const) {
      const ink400 = mixSrgb(rgb(resolveHex('ink-300', theme)), pct, rgb(resolveHex('bg-100', theme)))
      for (const layer of ['bg-000', 'bg-100', 'bg-200', 'bg-300', 'bg-400']) {
        expect(
          contrast(ink400, rgb(resolveHex(layer, theme))),
          `${theme} --ink-400 on ${layer}`,
        ).toBeGreaterThanOrEqual(3)
      }
      // 恐贪走势缺口标签叠在 12% 中性灰缺口底 + 12% 情绪色带之上仍须 ≥ 3:1
      const tinted = mixSrgb(
        rgb(resolveHex('line-100', theme)),
        12,
        mixSrgb(rgb(resolveHex('status-warn', theme)), 12, rgb(resolveHex('bg-100', theme))),
      )
      expect(contrast(ink400, tinted), `${theme} --ink-400 on tinted gap band`).toBeGreaterThanOrEqual(3)
    }
  })

  it('LiveBook 阶梯模式下 --ob-text 走主题变量 var(--ink-100)，不再写死浅灰 #dbdbdb', () => {
    const source = readFileSync(new URL('../panels/order-book/LiveBook.tsx', import.meta.url), 'utf8')
    expect(source).toContain("'--ob-text': 'var(--ink-100)'")
    expect(source.toLowerCase()).not.toContain('#dbdbdb')
  })

  it('NextSealView 热力底格用 opacity（无描边，像素一致），对比度采样可按实际叠色计算', () => {
    const ns = readFileSync(new URL('../analysis/adapters/NextSealView.tsx', import.meta.url), 'utf8')
    expect(ns).toContain('className="kc-ns-heat"')
    expect(ns).toContain('opacity={Math.min(0.5, chance * 0.6)}')
    expect(ns).not.toContain('fillOpacity={Math.min(0.5, chance * 0.6)}')
  })
})
