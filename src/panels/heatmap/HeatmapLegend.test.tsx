// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { HeatmapLegend } from './HeatmapLegend'
import { amountUnitOf, heatGradient, legendAmount, SAMPLE_MAX_RADIUS, sampleRadii } from './heatmap-legend'
import type { HeatmapLegend as Readings } from './heatmap-view'
import { PALETTES, paletteById, paletteGradient } from './palettes'
import { heatmapSpec } from './spec'

beforeAll(() => activateLocale('zh-CN'))

const render = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

const READINGS: Readings = {
  heat: { lower: 12.5, upper: 480 },
  bubbles: { large: { amount: 36, radius: 20 }, median: { amount: 4, radius: 6 }, minimum: 0.81 },
}

const props = {
  palette: 'soft',
  lowerCutoff: 20,
  upperCutoff: 98,
  heatmap: true,
  depth: true,
  bubbles: true,
  bubbleCalc: 'delta' as const,
  mode: '2d' as const,
  legend: READINGS as Readings | null,
  unit: 'BTC' as string | null,
  folded: false,
  onFold: () => {},
  onHide: () => {},
}

describe('热力图图例', () => {
  it('2D：三段各说各的，数字就是画家回报的读数，单位跟着品种', () => {
    const html = render(<HeatmapLegend {...props} />)
    expect(html).toContain('挂单流动性（历史）')
    expect(html).toContain('当前盘口深度')
    expect(html).toContain('主动成交气泡')
    expect(html).toContain('买挂单')
    expect(html).toContain('卖挂单')
    expect(html).toContain('主动买')
    expect(html).toContain('主动卖')
    // 色条两端、圆样、最小量都是读数本身。
    expect(html).toContain(legendAmount(12.5, null))
    expect(html).toContain(legendAmount(480, 'BTC'))
    expect(html).toContain(`中位 ${legendAmount(4, 'BTC')}`)
    expect(html).toContain(`最大 ${legendAmount(36, 'BTC')}`)
    expect(html).toContain(legendAmount(0.81, 'BTC'))
    expect(html).toContain('第 20–98 百分位')
    expect(html).toContain('买卖差（Delta）')
    expect(html).not.toContain('3D 的高度')
  })

  it('读数一变，图例上的数就变；色板与截断百分位一变，色条与说明就变', () => {
    const base = render(<HeatmapLegend {...props} />)
    const moved = render(
      <HeatmapLegend
        {...props}
        palette="inferno"
        lowerCutoff={35}
        upperCutoff={90}
        legend={{ ...READINGS, heat: { lower: 77, upper: 1234 } }}
      />,
    )
    expect(moved).not.toBe(base)
    expect(moved).toContain(legendAmount(1234, 'BTC'))
    expect(moved).not.toContain(legendAmount(480, 'BTC'))
    expect(moved).toContain('第 35–90 百分位')
    // 色条的渐变就是当前色板的渐变（jsdom 外的 SSR 会把 style 原样写进去，且 & 之类会转义，所以只查色标颜色）。
    expect(moved).toContain('#fca50a')
    expect(base).not.toContain('#fca50a')
  })

  it('大小按成交量时，说明里写成交量；没有单位的品种只写数', () => {
    const html = render(<HeatmapLegend {...props} bubbleCalc="volume" unit={null} />)
    expect(html).toContain('聚合窗内的成交量')
    expect(html).not.toContain('Delta')
    expect(html).toContain(`最大 ${legendAmount(36, null)}`)
    expect(html).not.toContain('BTC')
  })

  it('3D：没有深度条一段，色条同一份，多一行说高度是什么', () => {
    const html = render(<HeatmapLegend {...props} mode="3d" />)
    expect(html).not.toContain('当前盘口深度')
    expect(html).toContain('3D 的高度')
    expect(html).toContain('data-mode="3d"')
    expect(html).toContain(legendAmount(480, 'BTC'))
  })

  it('还没有读数：色条两端与圆样写「—」与「可见区没有气泡」，不编数', () => {
    const html = render(<HeatmapLegend {...props} legend={null} />)
    expect(html).toContain('可见区没有气泡')
    expect(html).toContain('—')
    expect(html).not.toContain(legendAmount(480, 'BTC'))
  })

  it('收起时只剩标题行；各层都关了就整块不画', () => {
    const folded = render(<HeatmapLegend {...props} folded />)
    expect(folded).toContain('data-folded="true"')
    expect(folded).toContain('aria-expanded="false"')
    expect(folded).not.toContain('挂单流动性（历史）')
    expect(render(<HeatmapLegend {...props} heatmap={false} depth={false} bubbles={false} />)).toBe('')
    // 只开一层，只写那一层。
    const only = render(<HeatmapLegend {...props} heatmap={false} depth={false} />)
    expect(only).toContain('主动成交气泡')
    expect(only).not.toContain('挂单流动性（历史）')
  })
})

describe('图例的纯逻辑', () => {
  it('量的单位：稳定币计价的加密现货与永续用基础币，其余不猜', () => {
    const btc = { category: 'crypto', product: 'perp', base: 'BTC', quote: 'USDT' }
    expect(amountUnitOf(btc)).toBe('BTC')
    expect(amountUnitOf({ ...btc, product: 'spot', quote: 'USDC' })).toBe('BTC')
    expect(amountUnitOf({ ...btc, product: 'future' })).toBeNull()
    expect(amountUnitOf({ ...btc, quote: 'BTC' })).toBeNull()
    expect(amountUnitOf({ ...btc, category: 'stock' })).toBeNull()
    expect(amountUnitOf(null)).toBeNull()
  })

  it('没有读数是「—」，有读数带单位', () => {
    expect(legendAmount(null, 'BTC')).toBe('—')
    expect(legendAmount(undefined, null)).toBe('—')
    expect(legendAmount(Number.NaN, 'BTC')).toBe('—')
    expect(legendAmount(2, 'BTC')).toMatch(/ BTC$/)
    expect(legendAmount(2, null)).not.toMatch(/BTC/)
  })

  it('圆样：不大于上限按真实半径，超过上限两个等比缩小', () => {
    // 最大半径 20 超过上限 18：两个都乘 0.9。
    const scaled = sampleRadii(READINGS.bubbles!)
    expect(scaled.large).toBe(18)
    expect(scaled.median).toBeCloseTo(5.4, 10)
    const big = { large: { amount: 9, radius: 60 }, median: { amount: 3, radius: 30 }, minimum: 0.1 }
    const small = sampleRadii(big)
    expect(small.large).toBe(SAMPLE_MAX_RADIUS)
    // 面积之比不变：半径之比 30 / 60。
    expect(small.median / small.large).toBeCloseTo(0.5, 10)
    const near = sampleRadii({ ...big, large: { amount: 9, radius: 10 }, median: { amount: 3, radius: 5 } })
    expect(near).toEqual({ median: 5, large: 10 })
  })

  it('色条就是色板的渐变：每套色板各不相同，不认识的 id 用默认色板', () => {
    const gradients = new Set(PALETTES.map((palette) => heatGradient(palette.id)))
    expect(gradients.size).toBe(PALETTES.length)
    expect(heatGradient('soft')).toBe(paletteGradient(paletteById('soft')))
    expect(heatGradient('no-such-palette')).toBe(heatGradient('soft'))
  })

  it('设置里有「显示图例」，默认开，在热力页', () => {
    const field = heatmapSpec.fields.find((one) => one.key === 'legend')
    expect(field).toMatchObject({ type: 'bool', default: true, tab: 'heat' })
  })
})
