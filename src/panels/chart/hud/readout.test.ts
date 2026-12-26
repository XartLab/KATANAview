// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { StudyReadout } from '@katanaview/chart'
import type { Layer } from '../../kit/types'
import type { LegendValues } from '../LiveChart'
import { barReadout, compactNumber, compareText, layerTitle, layerValues } from './readout'

const values = (patch: Partial<LegendValues> = {}): LegendValues => ({
  bar: { time: 0, open: 100, high: 112.5, low: 98.25, close: 105.5, volume: 1234 },
  barTime: { date: '周二 2026-10-06', clock: '14:35' },
  previousClose: 100,
  dayClose: 102,
  precision: 2,
  studies: [],
  compares: {},
  latest: false,
  ...patch,
})

describe('成交量缩写', () => {
  it('1 万起写 K，百万写 M，十亿写 B；小的按量级留小数', () => {
    expect(compactNumber(12.3456)).toBe('12.346')
    expect(compactNumber(1234)).toBe('1234.0')
    expect(compactNumber(12_345)).toBe('12.35K')
    expect(compactNumber(2_500_000)).toBe('2.50M')
    expect(compactNumber(3_210_000_000)).toBe('3.21B')
  })
})

describe('K 线读数', () => {
  it('开高低收按图的价格精度写，涨跌带符号与百分比，量用缩写', () => {
    const bar = barReadout(values())
    expect(bar.ohlc.open).toEqual({ value: 100, text: '100.00' })
    expect(bar.ohlc.high.text).toBe('112.50')
    expect(bar.ohlc.low.text).toBe('98.25')
    expect(bar.ohlc.close).toEqual({ value: 105.5, text: '105.50' })
    expect(bar.change).toEqual({ value: 5.5, text: '+5.50 (+5.50%)', tone: 'up' })
    expect(bar.volume).toBe('1234.0')
  })

  it('价格精度跟着图走（3 位小数）、跌的涨跌是负数按跌着色', () => {
    const bar = barReadout(
      values({
        precision: 3,
        previousClose: 110,
        bar: { time: 0, open: 1, high: 2, low: 0.5, close: 99, volume: 25_000 },
      }),
    )
    expect(bar.ohlc.low.text).toBe('0.500')
    expect(bar.change).toEqual({ value: -11, text: '-11.000 (-10.00%)', tone: 'down' })
    expect(bar.volume).toBe('25.00K')
  })

  it('没有上一根（第一根）时涨跌是「—」，不着色', () => {
    expect(barReadout(values({ previousClose: null })).change).toEqual({ value: null, text: '—', tone: null })
  })

  it('比昨天收盘的涨跌：基准是昨天最后一根的收盘，不是上一根；写法跟柱的涨跌一样', () => {
    const bar = barReadout(values({ previousClose: 100, dayClose: 102 }))
    expect(bar.change.text).toBe('+5.50 (+5.50%)')
    expect(bar.dayChange.value).toBeCloseTo(3.5, 10)
    expect(bar.dayChange.text).toBe('+3.50 (+3.43%)')
    expect(bar.dayChange.tone).toBe('up')
    const down = barReadout(values({ dayClose: 110, precision: 3 })).dayChange
    expect(down.text).toBe('-4.500 (-4.09%)')
    expect(down.tone).toBe('down')
    // 收得跟昨天一样：0 算涨，带加号。
    expect(barReadout(values({ dayClose: 105.5 })).dayChange).toEqual({ value: 0, text: '+0.00 (+0.00%)', tone: 'up' })
  })

  it('没有昨天（第一天、3 日以上的周期）时比昨天收盘的涨跌是「—」，柱的涨跌不受影响', () => {
    const bar = barReadout(values({ dayClose: null }))
    expect(bar.dayChange).toEqual({ value: null, text: '—', tone: null })
    expect(bar.change.tone).toBe('up')
  })

  it('没有数据时每一项都是「—」', () => {
    const bar = barReadout(null)
    expect(bar.dayChange.text).toBe('—')
    expect(Object.values(bar.ohlc)).toEqual(Array(4).fill({ value: undefined, text: '—' }))
    expect(bar.change.text).toBe('—')
    expect(bar.volume).toBe('—')
  })
})

describe('比较的品种读数', () => {
  it('收盘价用品种自己的小数位，没对上这一根时「—」', () => {
    expect(compareText({ close: 2.5, precision: 4 })).toBe('2.5000')
    expect(compareText({ close: null, precision: 4 })).toBe('—')
    expect(compareText(undefined)).toBe('—')
  })
})

const layer = (ref: string, patch: Partial<Layer> = {}): Layer => ({ id: ref, ref, hidden: false, ...patch })
const bollinger: StudyReadout = {
  id: 'bollinger',
  pane: 'main',
  missing: null,
  hud: null,
  note: null,
  values: [
    { key: 'upper', title: '上轨', color: '#3c86d8', text: '110.25' },
    { key: 'basis', title: '中轨', color: '#ffc03a', text: '105.00' },
    { key: 'lower', title: '下轨', color: '#3c86d8', text: '99.75' },
  ],
}

describe('指标读数', () => {
  it('名字照 TradingView：短名加参数；指标库里没有的写它的编号', () => {
    expect(layerTitle(layer('rsi', { params: { length: 21 } }))).toBe('RSI 21 收盘')
    expect(layerTitle(layer('tape-patterns'))).toBe('tape-patterns')
  })

  it('名字和参数能分别关掉（设置 › 状态栏）；都关了是空串；指标库里没有的指标没有参数，只剩名字', () => {
    const rsi = layer('rsi', { params: { length: 21 } })
    expect(layerTitle(rsi, { name: true, args: false })).toBe('RSI')
    expect(layerTitle(rsi, { name: false, args: true })).toBe('21 收盘')
    expect(layerTitle(rsi, { name: false, args: false })).toBe('')
    expect(layerTitle(layer('tape-patterns'), { name: true, args: false })).toBe('tape-patterns')
    expect(layerTitle(layer('tape-patterns'), { name: false, args: true })).toBe('')
  })

  it('一个指标的每条线各有标题、颜色和排好格式的值', () => {
    const shown = layerValues(layer('bollinger'), bollinger, true)
    expect(shown).toEqual({ kind: 'values', values: bollinger.values, note: null })
  })

  it('指标给这一根的说明跟在值后面（量比盘中折算）；只有说明、没有线时只写说明（量比在非日 K 上）', () => {
    const ratio = { ...bollinger, id: 'volume-ratio', note: '折算中 · 已过 37 分钟' }
    expect(layerValues(layer('volume-ratio'), ratio, true)).toEqual({
      kind: 'values',
      values: bollinger.values,
      note: '折算中 · 已过 37 分钟',
    })
    expect(layerValues(layer('volume-ratio'), { ...ratio, values: [], note: '只在日 K 上算' }, true)).toEqual({
      kind: 'note',
      text: '只在日 K 上算',
    })
  })

  it('指标库里没有的写原因；隐藏的不写值；没连接或这一根没有值是「—」', () => {
    expect(layerValues(layer('tape-patterns'), undefined, true)).toEqual({
      kind: 'note',
      text: '指标库里没有这个指标了，可以从图上移除',
    })
    expect(layerValues(layer('bollinger', { hidden: true }), bollinger, true)).toEqual({ kind: 'hidden' })
    expect(layerValues(layer('bollinger'), bollinger, false)).toEqual({ kind: 'empty' })
    expect(layerValues(layer('bollinger'), undefined, true)).toEqual({ kind: 'empty' })
  })

  it('数据源没有主动买卖的写原因，不写空值', () => {
    expect(layerValues(layer('delta'), { ...bollinger, id: 'delta', missing: 'trades' }, true)).toEqual({
      kind: 'note',
      text: '数据源没有主动买卖',
    })
  })
})
