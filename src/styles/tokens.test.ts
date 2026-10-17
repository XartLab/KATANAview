import { describe, expect, it } from 'vitest'
import tokens from '../../design/tokens.json'

const color = (name: string) => tokens.color.tokens.find((token) => token.name === name)!.value.console
const rgb = (hex: string) => [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255)
const luminance = (channels: number[]) => channels.map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  .reduce((total, c, i) => total + c * [0.2126, 0.7152, 0.0722][i], 0)
const contrast = (foreground: number[], background: number[]) => (luminance(foreground) + 0.05) / (luminance(background) + 0.05)

describe('Console 辅助文字的表面组合', () => {
  it.each(['bg-000', 'bg-100', 'bg-200', 'bg-300', 'bg-400'])('%s 上保留至少 5:1 的余量', (surface) => {
    expect(contrast(rgb(color('ink-300')), rgb(color(surface)))).toBeGreaterThanOrEqual(5)
  })

  it('浮层内的数字框叠 3% 白底后仍至少 5:1', () => {
    const inputSurface = rgb(color('bg-400')).map((c) => c * 0.97 + 0.03)
    expect(contrast(rgb(color('ink-300')), inputSurface)).toBeGreaterThanOrEqual(5)
  })
})
