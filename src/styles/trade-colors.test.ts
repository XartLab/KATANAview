// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { decodeAppearance } from './appearance'
import {
  contrast,
  DEFAULT_CUSTOM_COLORS,
  inkOn,
  schemeChoice,
  schemeColors,
  schemeOf,
  SCHEME_IDS,
} from './trade-colors'

describe('配色存取', () => {
  it('没选过跟主题走；四套选了存得下、读回来是同一套', () => {
    expect(decodeAppearance(null).tradeColors).toBe(null)
    for (const scheme of SCHEME_IDS)
      expect(schemeOf(decodeAppearance(JSON.parse(JSON.stringify(schemeChoice(scheme)))))).toBe(scheme)
  })

  it('坏值回默认：不认识的预设、不是 #rrggbb 的颜色', () => {
    const bad = decodeAppearance({ tradeColors: 'rainbow', customColors: { up: 'red;x', down: '#ABCDEF', buy: 1 } })
    expect(bad.tradeColors).toBe(null)
    expect(bad.customColors).toEqual({ ...DEFAULT_CUSTOM_COLORS, down: '#abcdef' })
  })

  it('默认买=涨、卖=跌，红涨绿跌时一起换', () => {
    for (const scheme of ['tradingview', 'bluered', 'cn'] as const) {
      const { up, down, buy, sell } = schemeColors(scheme, DEFAULT_CUSTOM_COLORS)
      expect([buy, sell]).toEqual([up, down])
    }
    expect(schemeColors('cn', DEFAULT_CUSTOM_COLORS).up).toBe('#f23645')
  })
})

describe('按钮字色', () => {
  it('底色深用白字，浅用黑字，挑出来的对比度都过 3:1', () => {
    expect(inkOn('#089981')).toBe('#ffffff')
    expect(inkOn('#ffee58')).toBe('#000000')
    for (const color of ['#000000', '#ffffff', '#22ab94', '#f23645', '#5b9bd5', '#777777'])
      expect(contrast(color, inkOn(color))).toBeGreaterThanOrEqual(3)
  })
})
