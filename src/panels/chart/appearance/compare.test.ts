// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Layer } from '../../kit/types'
import { COMPARE_INPUTS, COMPARE_REF, compareActions, compareColorToken, compareViews } from './compare'
import { chartSpec } from '../spec'
import { layerColor } from '../indicators/studies'

const SIM2 = 'SIM2USDT-PERP.SIM'
const layer = (id: string, params: Layer['params'], hidden = false): Layer => ({ id, ref: COMPARE_REF, hidden, params })

describe('比较的品种', () => {
  it('相同百分比坐标轴：加一个放在主图价格轴上的比较图层（存品种与颜色），价格轴切成百分比；新价格坐标轴：放新轴上，不切', () => {
    expect(compareActions(SIM2, 'percent', '#9a6fe0')).toEqual([
      { type: 'addLayer', ref: COMPARE_REF, params: { symbol: SIM2, color: '#9a6fe0' } },
      { type: 'set', key: 'priceScale', value: 'percent' },
    ])
    expect(compareActions(SIM2, 'scale', '#3fa652')).toEqual([
      { type: 'addLayer', ref: COMPARE_REF, params: { symbol: SIM2, color: '#3fa652', axis: 'new' } },
    ])
  })

  it('新面板：存 axis: pane，不切百分比；图上这个比较品种放进以图层 id 命名的副图，不占价格轴（后面的新价格坐标轴照旧先占另一边）', () => {
    expect(compareActions(SIM2, 'pane', '#3fa652')).toEqual([
      { type: 'addLayer', ref: COMPARE_REF, params: { symbol: SIM2, color: '#3fa652', axis: 'pane' } },
    ])
    const views = compareViews([
      layer('p', { symbol: SIM2, axis: 'pane' }),
      layer('n', { symbol: 'SIM3USDT.SIM', axis: 'new' }),
    ])
    expect(views.map((view) => [view.id, view.pane, view.priceScaleId])).toEqual([
      ['p', 'p', 'right'],
      ['n', null, 'left'],
    ])
  })

  it('颜色是默认色（第 2 色）的不存：设置里不显示成改过', () => {
    expect(compareActions(SIM2, 'scale', '#3C86D8')).toEqual([
      { type: 'addLayer', ref: COMPARE_REF, params: { symbol: SIM2, axis: 'new' } },
    ])
  })

  it('颜色按先后从第 2 个系列色起取，不循环，第 7 个起是「其他」', () => {
    expect([0, 1, 5, 6, 9].map(compareColorToken)).toEqual([
      '--series-2',
      '--series-3',
      '--series-7',
      '--series-other',
      '--series-other',
    ])
  })

  it('图上怎么画：主图价格轴的在主价格轴那一边（默认 right）；新价格坐标轴第一个在另一边、后面的各自一条叠加轴；没存的、存的值不合法按默认；没写品种的不画', () => {
    const layers: Layer[] = [
      layer('a', { symbol: SIM2 }),
      { id: 'rsi', ref: 'rsi', hidden: false },
      layer('b', { symbol: 'SIM3USDT.SIM', axis: 'new', style: 'candles', color: '#123456' }, true),
      layer('c', { symbol: 'SIM4USDT.SIM', axis: 'new', style: 'nope', color: 'red' }),
      layer('d', {}),
    ]
    const views = compareViews(layers)
    expect(views).toEqual([
      { id: 'a', symbol: SIM2, style: 'line', color: '#3c86d8', priceScaleId: 'right', pane: null, hidden: false },
      {
        id: 'b',
        symbol: 'SIM3USDT.SIM',
        style: 'candles',
        color: '#123456',
        priceScaleId: 'left',
        pane: null,
        hidden: true,
      },
      {
        id: 'c',
        symbol: 'SIM4USDT.SIM',
        style: 'line',
        color: '#3c86d8',
        priceScaleId: 'compare-c',
        pane: null,
        hidden: false,
      },
    ])
  })

  it('主价格轴在左边：主图价格轴的比较品种跟到 left，新价格坐标轴的第一个换到 right', () => {
    const layers: Layer[] = [
      layer('a', { symbol: SIM2 }),
      layer('b', { symbol: 'SIM3USDT.SIM', axis: 'new' }),
      layer('c', { symbol: 'SIM4USDT.SIM', axis: 'new' }),
    ]
    expect(compareViews(layers, 'left').map((view) => view.priceScaleId)).toEqual(['left', 'right', 'compare-c'])
    expect(compareViews(layers, 'right').map((view) => view.priceScaleId)).toEqual(['right', 'left', 'compare-c'])
  })

  it('图表面板：比较图层叫「比较 代码」、不进「最近使用的指标」、设置里改坐标轴 / 样式 / 颜色', () => {
    expect(chartSpec.layerName?.(layer('a', { symbol: SIM2 }))).toBe('比较 SIM2USDT.P')
    expect(chartSpec.indicatorLayers?.(COMPARE_REF)).toBe(false)
    expect(chartSpec.indicatorLayers?.('rsi')).toBe(true)
    expect(chartSpec.layerInputs?.({ id: 'l', ref: COMPARE_REF, hidden: false })).toBe(COMPARE_INPUTS)
    expect(COMPARE_INPUTS.map((input) => input.key)).toEqual(['axis', 'style', 'color'])
  })
})

describe('设置栏对象菜单的色点', () => {
  it('指标取第一条线的颜色（RSI 是紫线，不是橙色），比较品种取它的线色，主图不经过这里', () => {
    expect(layerColor({ id: 'a', ref: 'rsi', hidden: false })).toBe('#9a6fe0')
    expect(layerColor({ id: 'b', ref: 'ema', hidden: false })).toBe('#3c86d8')
    // MACD 的第一个图形是柱，第一条线才是 MACD 线。
    expect(layerColor({ id: 'c', ref: 'macd', hidden: false })).not.toBe('#26a69a')
    expect(layerColor({ id: 'd', ref: COMPARE_REF, hidden: false, params: { symbol: SIM2, color: '#3fa652' } })).toBe(
      '#3fa652',
    )
  })

  it('要主动买卖的指标也取得到色；没实现的、画成表格的没有色', () => {
    expect(layerColor({ id: 'e', ref: 'cvd', hidden: false })).toMatch(/^#/)
    expect(layerColor({ id: 'f', ref: 'cluster-statistics', hidden: false })).toBeUndefined()
    expect(layerColor({ id: 'g', ref: 'no-such-indicator', hidden: false })).toBeUndefined()
  })

  it('图表面板把它接给设置栏', () => {
    expect(chartSpec.layerColor).toBe(layerColor)
  })
})
