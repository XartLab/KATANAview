// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { HeatmapKeyLegend } from './HeatmapKeyLegend'
import {
  amountUnitOf,
  heatGradient,
  legendAmount,
  legendBottom,
  SAMPLE_MAX_RADIUS,
  sampleRadii,
} from './heatmap-legend'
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
  source: 'book' as const,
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
  volume: true,
  cvd: false,
  folded: false,
  onFold: () => {},
  onHide: () => {},
}

const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
const titles = (html: string) => [...html.matchAll(/ title="([^"]*)"/g)].map((match) => match[1])

describe('热力图图例', () => {
  it('2D：每段一行，屏幕上只有标签与读数，数字就是画家回报的读数，单位跟着品种', () => {
    const html = render(<HeatmapKeyLegend {...props} />)
    const shown = text(html)
    expect(shown).toContain('挂单')
    expect(shown).toContain('买挂单')
    expect(shown).toContain('卖挂单')
    expect(shown).toContain('主动买')
    expect(shown).toContain('主动卖')
    // 色条两端（右端带单位，整个图例的单位只写这一处）、两个圆样的量。
    expect(shown).toContain(`${legendAmount(12.5, null)} ${legendAmount(480, 'BTC')}`)
    expect(shown).toContain(`${legendAmount(4, null)} ${legendAmount(36, null)}`)
    // 三段各是一个行：标题行之外只有 3 行。
    expect(html.match(/kc-heatmap-legend-row/g)).toHaveLength(3)
    expect(html).toContain('data-mode="2d"')
  })

  it('解释性的话不常驻：都在各行的悬停提示里（归一口径、百分位、面积与量、最小可画、圆样是谁）', () => {
    const html = render(<HeatmapKeyLegend {...props} />)
    const shown = text(html)
    for (const note of ['百分位', '归一', '面积', '像素', '中位', '3D 的高度']) expect(shown).not.toContain(note)
    const tips = titles(html).join('\n')
    expect(tips).toContain('20 到 98 百分位')
    expect(tips).toContain('买卖差（Delta）')
    expect(tips).toContain('面积跟成交量成正比')
    expect(tips).toContain('半径不到 3 像素')
    expect(tips).toContain(legendAmount(0.81, 'BTC'))
    expect(tips).toContain('中位数')
    expect(tips).toContain('条长按最大的一档来算')
    expect(tips).not.toContain('3D 高度')
  })

  it('读数一变，图例上的数就变；色板与截断百分位一变，色条与提示就变', () => {
    const base = render(<HeatmapKeyLegend {...props} />)
    const moved = render(
      <HeatmapKeyLegend
        {...props}
        palette="inferno"
        lowerCutoff={35}
        upperCutoff={90}
        legend={{ ...READINGS, heat: { lower: 77, upper: 1234 } }}
      />,
    )
    expect(moved).not.toBe(base)
    expect(text(moved)).toContain(legendAmount(1234, 'BTC'))
    expect(text(moved)).not.toContain(legendAmount(480, 'BTC'))
    expect(titles(moved).join('')).toContain('35 到 90 百分位')
    // 色条的渐变就是当前色板的渐变（SSR 把 style 原样写进去，只查色标颜色）。
    expect(moved).toContain('#fca50a')
    expect(base).not.toContain('#fca50a')
  })

  it('大小按成交量时，提示里写成交量；没有单位的品种只写数', () => {
    const html = render(<HeatmapKeyLegend {...props} bubbleCalc="volume" unit={null} />)
    expect(titles(html).join('\n')).toContain('聚合窗内的成交量')
    expect(html).not.toContain('Delta')
    expect(text(html)).toContain(legendAmount(36, null))
    expect(text(html)).not.toContain('BTC')
  })

  it('3D：没有深度条一行，色条同一份，高度说明在提示里；贴底（不让开底条）', () => {
    const html = render(<HeatmapKeyLegend {...props} mode="3d" />)
    expect(text(html)).not.toContain('买挂单')
    expect(html.match(/kc-heatmap-legend-row/g)).toHaveLength(2)
    expect(titles(html).join('\n')).toContain('3D 高度是同一个量')
    expect(html).toContain('data-mode="3d"')
    expect(html).not.toContain('style="bottom')
    expect(text(html)).toContain(legendAmount(480, 'BTC'))
  })

  it('2D：放在成交量条与 CVD 条上面，画着哪条就让开哪条', () => {
    const both = render(<HeatmapKeyLegend {...props} volume cvd />)
    expect(both).toContain(legendBottom(true, true))
    expect(render(<HeatmapKeyLegend {...props} volume cvd={false} />)).toContain(legendBottom(true, false))
    expect(render(<HeatmapKeyLegend {...props} volume={false} cvd={false} />)).toContain(legendBottom(false, false))
  })

  it('还没有读数：色条两端写「—」，圆样处写「可见区没有气泡」，不编数', () => {
    const html = render(<HeatmapKeyLegend {...props} legend={null} />)
    expect(text(html)).toContain('可见区没有气泡')
    expect(text(html)).toContain('— —')
    expect(text(html)).not.toContain(legendAmount(480, 'BTC'))
  })

  it('收起时只剩标题行；各层都关了就整块不画', () => {
    const folded = render(<HeatmapKeyLegend {...props} folded />)
    expect(folded).toContain('data-folded="true"')
    expect(folded).toContain('aria-expanded="false"')
    expect(folded).not.toContain('kc-heatmap-legend-row')
    expect(render(<HeatmapKeyLegend {...props} heatmap={false} depth={false} bubbles={false} />)).toBe('')
    // 只开一层，只写那一层。
    const only = render(<HeatmapKeyLegend {...props} heatmap={false} depth={false} />)
    expect(only).toContain('主动买')
    expect(only).not.toContain('kc-heatmap-legend-bar')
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

  it('圆样：最大半径缩到上限，中位按同一比例；不超过上限的按真实半径', () => {
    // 最大半径 20 超过上限 8：两个都乘 0.4。
    const scaled = sampleRadii(READINGS.bubbles!)
    expect(SAMPLE_MAX_RADIUS).toBe(8)
    expect(scaled.large).toBe(8)
    expect(scaled.median).toBeCloseTo(2.4, 10)
    const big = { large: { amount: 9, radius: 60 }, median: { amount: 3, radius: 30 }, minimum: 0.1 }
    const small = sampleRadii(big)
    expect(small.large).toBe(SAMPLE_MAX_RADIUS)
    // 面积之比不变：半径之比 30 / 60。
    expect(small.median / small.large).toBeCloseTo(0.5, 10)
    const near = sampleRadii({ ...big, large: { amount: 9, radius: 6 }, median: { amount: 3, radius: 3 } })
    expect(near).toEqual({ median: 3, large: 6 })
  })

  it('图例底边：让开时间轴，再让开画着的成交量条与 CVD 条（公式同画法：像素上限与画面高度的几成取小）', () => {
    expect(legendBottom(false, false)).toBe('calc(22px + 0px + 0px + var(--space-1))')
    expect(legendBottom(true, false)).toContain('min(48px, (100% - 22px) * 0.12)')
    expect(legendBottom(true, true)).toContain('min(56px, (100% - 22px) * 0.14)')
    expect(legendBottom(false, true)).not.toContain('48px')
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
