// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { studyDef } from '@katanaview/chart'
import { catalogs } from '../../../i18n/i18n'
import {
  INDICATOR_CATEGORIES,
  INDICATORS,
  PRESETS,
  indicatorDef,
  presetsFor,
  searchIndicators,
} from './indicators'
import { requirementOf } from './indicator-needs'
import { layerDef, layerInputs, studyLabel, studySpecs } from './studies'

describe('指标注册表', () => {
  it('ref 唯一，分类都有中文名', () => {
    expect(new Set(INDICATORS.map((item) => item.ref)).size).toBe(INDICATORS.length)
    const categories = new Set(INDICATOR_CATEGORIES)
    for (const item of INDICATORS) expect(categories.has(item.category)).toBe(true)
  })

  it('目录里列出来的每一个都有算法，加到图上画得出来', () => {
    const empty = INDICATORS.filter((item) => layerDef({ id: 'x', ref: item.ref, hidden: false }) === undefined)
    expect(empty.map((item) => item.ref)).toEqual([])
  })

  it('常用组合只引用存在的指标', () => {
    for (const preset of PRESETS)
      for (const ref of preset.refs) expect(indicatorDef(ref), `${preset.id} → ${ref}`).toBeDefined()
  })

  it('常用组合按市场排：A 股先通达信常用与经典技术，订单流组合收起；加密照原次序、不列 A 股专用的（#2271）', () => {
    const cn = presetsFor('cn')
    expect(cn.shown.map((item) => item.id).slice(0, 2)).toEqual(['tdx-common', 'classic'])
    expect(cn.folded.map((item) => item.id)).toEqual(['delta-divergence', 'absorption', 'big-money'])
    expect(cn.shown.some((item) => item.orderFlow)).toBe(false)
    expect(presetsFor('cn').shown.length + presetsFor('cn').folded.length).toBe(PRESETS.length)
    const general = presetsFor('general')
    expect(general.folded).toEqual([])
    expect(general.shown.map((item) => item.id)).toEqual(PRESETS.filter((item) => !item.market).map((item) => item.id))
    expect(general.shown[0]?.id).toBe('delta-divergence')
  })

  it('数据需求：只要 K 线的不差数据（CVD 用 K 线自带的主动买入量），要每笔单、每个价位的写逐笔，持仓量单列', () => {
    expect(requirementOf(indicatorDef('rsi')!)).toBeNull()
    expect(requirementOf(indicatorDef('cvd')!)).toBeNull()
    expect(requirementOf(indicatorDef('vsa-wsd')!)).toBeNull()
    expect(requirementOf(indicatorDef('cluster-search')!)).toBe('逐笔')
    expect(requirementOf(indicatorDef('open-interest')!)).toBe('持仓量')
  })
})

describe('图层与指标引擎', () => {
  it('只有有计算实现的图层进引擎，参数和显示跟着走', () => {
    expect(
      studySpecs([
        { id: 'a', ref: 'rsi', hidden: false, params: { length: 21 } },
        { id: 'b', ref: 'tape-patterns', hidden: false },
        { id: 'c', ref: 'ema', hidden: true },
      ]),
    ).toEqual([
      { id: 'a', type: 'rsi', inputs: { length: 21 }, visible: true },
      { id: 'c', type: 'ema', inputs: undefined, visible: false },
    ])
  })

  it('参数表照指标定义；来源是下拉；没实现的给出原因', () => {
    const inputs = layerInputs({ id: 'l', ref: 'rsi', hidden: false })
    if (typeof inputs === 'string') throw new Error(inputs)
    expect(inputs.map((input) => [input.key, input.type])).toEqual([
      ['length', 'number'],
      ['source', 'enum'],
      ['upper', 'number'],
      ['middle', 'number'],
      ['lower', 'number'],
      ['smoothing', 'enum'],
      ['smoothingLength', 'number'],
      ['smoothingMult', 'number'],
    ])
    expect(layerInputs({ id: 'l', ref: 'tape-patterns', hidden: false })).toBe('指标库里没有这个指标了，可以从图上移除')
  })

  it('图例名照 TradingView：短名 + 参数；样式、过滤、会话一类标了不进图例的不写', () => {
    expect(studyLabel(studyDef('rsi')!, { length: 21 })).toBe('RSI 21 收盘')
    expect(studyLabel(studyDef('cvd')!, { mode: 'line', session: 'custom', sessionStart: 8 })).toBe('CVD')
    expect(studyLabel(studyDef('delta')!, { mode: 'histogram', filter: 5 })).toBe('Delta')
    expect(studyLabel(studyDef('cluster-statistics')!, { session: 'none' })).toBe('簇统计')
  })

  it('大单的最小量、最大量是 0 时图例写「自动」「不限」，不写「0 0」（#1132）；给了数照写数', () => {
    expect(studyLabel(studyDef('big-trades')!, {})).toBe('大单 分开（买卖各算一个） 自动 不限')
    expect(studyLabel(studyDef('big-trades')!, { minVolume: 5, maxVolume: 50 })).toBe('大单 分开（买卖各算一个） 5 50')
  })

  it('选项参数在参数窗里是下拉', () => {
    const inputs = layerInputs({ id: 'l', ref: 'delta', hidden: false })
    if (typeof inputs === 'string') throw new Error(inputs)
    expect(inputs.find((input) => input.key === 'mode')).toMatchObject({ type: 'enum', default: 'candles' })
  })
})

describe('搜索', () => {
  // 英文原名是搜索别名，来自英文目录；界面开着中文时它不会自己加载（IndicatorDialog 用 useLocaleLoaded 加载）。
  beforeAll(() => catalogs.load('en'))

  it('中文名命中排在别名命中前面，名称开头命中最前', () => {
    const hits = searchIndicators('delta')
    expect(hits[0].item.ref).toBe('delta')
    expect(hits[0].alias).toBeNull()
    const cvd = hits.find((hit) => hit.item.ref === 'cvd')
    expect(cvd?.alias).toBe('Cumulative Volume Delta')
  })

  it('英文全名也能搜到中文名的指标', () => {
    // 布林带宽度、%B、布林 K 线（TradingView 的）也叫 Bollinger，排在后面。
    expect(searchIndicators('bollinger')[0].item.ref).toBe('bollinger')
    // 名字改成「相对强弱指数 RSI」以后，敲 RSI 仍是它在最前，不是「RSI 背离」
    expect(searchIndicators('RSI')[0].item.ref).toBe('rsi')
    expect(searchIndicators('布林')[0].item.ref).toBe('bollinger')
    expect(searchIndicators('engulfing').map((hit) => hit.item.ref)).toEqual([
      'pattern-engulfing-bearish',
      'pattern-engulfing-bullish',
    ])
  })

  it('旧名、缩写、换名前的写法也能搜到改名后的指标（别名按 ref 挂，#1525）', () => {
    expect(searchIndicators('kd').map((hit) => hit.item.ref)).toContain('stochastic')
    expect(searchIndicators('随机指标 KD').map((hit) => hit.item.ref)).toContain('stochastic')
    expect(searchIndicators('双均线交叉').map((hit) => hit.item.ref)).toContain('ma2-cross')
    expect(searchIndicators('成交量差').map((hit) => hit.item.ref)).toEqual(expect.arrayContaining(['delta', 'cvd']))
  })

  it('空查询返回整个池子', () => {
    expect(searchIndicators('  ')).toHaveLength(INDICATORS.length)
  })
})
