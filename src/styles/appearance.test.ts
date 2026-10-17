import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { applyAppearance } from './appearance'

type Token = { name: string; value: Record<string, string>; reduced?: Record<string, string> }
const tokens = (JSON.parse(readFileSync('design/tokens.json', 'utf8')) as { color: { tokens: Token[] } }).color.tokens

// 解出 {引用}，得到某个主题下 token 的最终值。
const value = (name: string, theme: string): string => {
  const raw = tokens.find((token) => token.name === name)!.value[theme]!
  const ref = /^\{(.+)\}$/.exec(raw)
  return ref ? value(ref[1]!, theme) : raw
}

// WCAG 相对亮度与对比度。
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

describe('Graphite 的色板', () => {
  it('每个主题化的颜色都有 Graphite 的值', () => {
    const missing = tokens.filter((token) => token.value.graphite === undefined).map((token) => token.name)
    expect(missing).toEqual([])
  })

  it('相邻层亮度对比 ≥ 1.12，一眼分得出层次', () => {
    const layers = ['bg-000', 'bg-100', 'bg-200', 'bg-300', 'bg-400']
    for (const [i, layer] of layers.slice(1).entries()) {
      expect(contrast(value(layer, 'graphite'), value(layers[i]!, 'graphite'))).toBeGreaterThanOrEqual(1.12)
    }
  })

  it('文字层在面板主体（bg-300）上 ≥ 12 / 8 / 5：1，装饰层不到 4.5', () => {
    const plate = value('bg-300', 'graphite')
    expect(contrast(value('ink-100', 'graphite'), plate)).toBeGreaterThanOrEqual(12)
    expect(contrast(value('ink-200', 'graphite'), plate)).toBeGreaterThanOrEqual(8)
    expect(contrast(value('ink-300', 'graphite'), plate)).toBeGreaterThanOrEqual(5)
    expect(contrast(value('ink-400', 'graphite'), plate)).toBeLessThan(4.5)
  })

  it('减少透明度下玻璃变成不透明的 bg-400', () => {
    for (const name of ['glass-bg', 'glass-edge']) {
      expect(tokens.find((token) => token.name === name)!.reduced?.graphite).toBeDefined()
    }
    expect(tokens.find((token) => token.name === 'glass-bg')!.reduced!.graphite).toBe('{bg-400}')
  })
})

describe('applyAppearance', () => {
  const fakeRoot = () => {
    const root = { dataset: {} as Record<string, string | undefined>, ownerDocument: { querySelector: () => null } }
    return root as unknown as HTMLElement
  }
  // getComputedStyle 在 node 里没有：只测不碰它的部分
  globalThis.getComputedStyle = (() => ({ getPropertyValue: () => '' })) as unknown as typeof getComputedStyle

  it('主题写到 data-theme；设置里的开关或系统的偏好，任一开着就 data-transparency=reduced', () => {
    const root = fakeRoot()
    applyAppearance(root, { theme: 'graphite', reduceTransparency: false }, false)
    expect(root.dataset.theme).toBe('graphite')
    expect(root.dataset.transparency).toBeUndefined()
    applyAppearance(root, { theme: 'graphite', reduceTransparency: true }, false)
    expect(root.dataset.transparency).toBe('reduced')
    applyAppearance(root, { theme: 'console', reduceTransparency: false }, true)
    expect(root.dataset.theme).toBe('console')
    expect(root.dataset.transparency).toBe('reduced')
  })
})
