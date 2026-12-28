// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { StudyReadout } from '@katanaview/chart'
import type { Layer } from '../../kit/types'
import { dataWindowModel, type DataWindowInput } from './data-window'
import type { LegendValues } from '../LiveChart'
import { barReadout } from './readout'

const study = (id: string, pane: string, values: StudyReadout['values']): StudyReadout => ({
  id,
  pane,
  values,
  missing: null,
  hud: null,
  note: null,
})

const rsi = study('r1', 'r1', [{ key: 'rsi', title: 'RSI', color: '#9a6fe0', text: '55.12' }])
const bollinger = study('b1', 'main', [
  { key: 'upper', title: '上轨', color: '#3c86d8', text: '110.25' },
  { key: 'basis', title: '中轨', color: '#ffc03a', text: '105.00' },
  { key: 'lower', title: '下轨', color: '#3c86d8', text: '99.75' },
])

const values = (patch: Partial<LegendValues> = {}): LegendValues => ({
  bar: { time: 0, open: 100, high: 112.5, low: 98.25, close: 105.5, volume: 25_000 },
  barTime: { date: '周二 2026-10-06', clock: '14:35' },
  previousClose: 100,
  dayClose: 102,
  precision: 2,
  studies: [bollinger, rsi],
  compares: { c1: { close: 2.5, precision: 4 } },
  latest: false,
  ...patch,
})

const layer = (id: string, ref: string, patch: Partial<Layer> = {}): Layer => ({ id, ref, hidden: false, ...patch })
const layers = [
  layer('b1', 'bollinger'),
  layer('r1', 'rsi', { params: { length: 14 } }),
  layer('c1', 'compare', { params: { symbol: 'SIM2USDT-PERP.SIM' } }),
]

const input = (patch: Partial<DataWindowInput> = {}): DataWindowInput => ({
  values: values(),
  live: true,
  layers,
  showVolume: true,
  hideIndicators: false,
  compares: { colors: new Map([['c1', '#3c86d8']]), notes: new Map() },
  ...patch,
})

const texts = (rows: { key: string; text: string }[]) => Object.fromEntries(rows.map((row) => [row.key, row.text]))

describe('数据窗口的 K 线读数', () => {
  it('日期、时间、开高低收、涨跌、量，数字跟图例同一套格式', () => {
    const model = dataWindowModel(input())
    expect(texts(model.rows)).toEqual({
      date: '周二 2026-10-06',
      time: '14:35',
      open: '100.00',
      high: '112.50',
      low: '98.25',
      close: '105.50',
      change: '+5.50 (+5.50%)',
      volume: '25.00K',
    })
    // 图例读的是同一个函数的结果，位数和缩写不会跟这里对不上。
    const bar = barReadout(values())
    expect(model.rows.find((row) => row.key === 'close')?.text).toBe(bar.ohlc.close.text)
    expect(model.rows.find((row) => row.key === 'change')?.text).toBe(bar.change.text)
    expect(model.rows.find((row) => row.key === 'volume')?.text).toBe(bar.volume)
  })

  it('日期和时刻分两行；日线及以上的柱只有日期，不列时间一行', () => {
    const labels = (patch: Partial<LegendValues>) =>
      dataWindowModel(input({ values: values(patch) })).rows.map((row) => row.label)
    expect(labels({})).toEqual(['日期', '时间', '开盘', '最高', '最低', '收盘', '涨跌', '成交量'])
    const daily = values({ barTime: { date: '周二 2026-10-06', clock: null } })
    const model = dataWindowModel(input({ values: daily }))
    expect(model.rows.map((row) => row.label)).toEqual(['日期', '开盘', '最高', '最低', '收盘', '涨跌', '成交量'])
    expect(model.rows[0].text).toBe('周二 2026-10-06')
  })

  it('涨跌按正负着色；设置里关了成交量就不写量', () => {
    expect(dataWindowModel(input()).rows.find((row) => row.key === 'change')?.tone).toBe('up')
    const down = dataWindowModel(input({ values: values({ previousClose: 120 }), showVolume: false }))
    expect(down.rows.find((row) => row.key === 'change')?.tone).toBe('down')
    expect(down.rows.map((row) => row.key)).not.toContain('volume')
  })

  it('跟着最新一根时标出来；十字线在某一根上、没连接时都不标', () => {
    expect(dataWindowModel(input({ values: values({ latest: true }) })).latest).toBe(true)
    expect(dataWindowModel(input()).latest).toBe(false)
    expect(dataWindowModel(input({ values: values({ latest: true }), live: false })).latest).toBe(false)
  })

  it('没有数据（没连接、图还没建好）时每一项都是「—」，不放样本数', () => {
    const model = dataWindowModel(input({ values: null, live: false }))
    expect(Object.values(texts(model.rows)).every((text) => text === '—')).toBe(true)
    expect(model.rows.slice(0, 2).map((row) => row.label)).toEqual(['日期', '时间'])
    for (const section of model.sections) {
      expect(section.rows.map((row) => row.text).concat(section.note ?? '')).not.toContain('55.12')
    }
  })
})

describe('数据窗口里的指标', () => {
  it('每个指标一节，各条线各一行，带线的颜色；副图里的指标也在', () => {
    const model = dataWindowModel(input())
    const boll = model.sections.find((section) => section.id === 'b1')!
    expect(boll.title).toBe('BB 20 2 收盘 SMA')
    expect(boll.rows.map((row) => [row.label, row.text, row.color])).toEqual([
      ['上轨', '110.25', '#3c86d8'],
      ['中轨', '105.00', '#ffc03a'],
      ['下轨', '99.75', '#3c86d8'],
    ])
    const sub = model.sections.find((section) => section.id === 'r1')!
    expect(sub.title).toBe('RSI 14 收盘')
    expect(sub.rows).toEqual([{ key: 'rsi', label: 'RSI', text: '55.12', color: '#9a6fe0', title: 'RSI' }])
  })

  it('指标的值就是引擎排好的字，跟图例读到的一样', () => {
    const model = dataWindowModel(input())
    for (const readout of values().studies) {
      const section = model.sections.find((item) => item.id === readout.id)!
      expect(section.rows.map((row) => row.text)).toEqual(readout.values.map((value) => value.text))
    }
  })

  it('隐藏的指标写「已隐藏」并变淡；指标库里没有的写原因；表格副图没有一条条的线，不列', () => {
    const model = dataWindowModel(
      input({
        layers: [
          layer('b1', 'bollinger', { hidden: true }),
          layer('x1', 'tape-patterns'),
          layer('t1', 'cluster-statistics'),
        ],
        values: values({ studies: [bollinger, study('t1', 't1', [])] }),
      }),
    )
    expect(model.sections.map((section) => section.id)).toEqual(['b1', 'x1'])
    expect(model.sections[0]).toMatchObject({ muted: true, note: '已隐藏', rows: [] })
    expect(model.sections[1]).toMatchObject({ muted: false, note: '指标库里没有这个指标了，可以从图上移除', rows: [] })
  })

  it('设置里隐藏了指标就不列指标，比较的品种仍在（跟图例一致）', () => {
    const model = dataWindowModel(input({ hideIndicators: true }))
    expect(model.sections.map((section) => section.id)).toEqual(['c1'])
  })
})

describe('数据窗口里比较的品种', () => {
  it('写品种代码和线色，收盘价用品种自己的小数位', () => {
    const [compare] = dataWindowModel(input()).sections.filter((section) => section.id === 'c1')
    expect(compare).toMatchObject({ title: 'SIM2USDT.P', color: '#3c86d8', muted: false, note: null })
    expect(compare.rows).toEqual([{ key: 'close', label: '收盘', text: '2.5000' }])
  })

  it('接不上、没数据时写原因；这一根没对上是「—」', () => {
    const noted = dataWindowModel(input({ compares: { colors: new Map(), notes: new Map([['c1', '无此品种']]) } }))
    expect(noted.sections.find((section) => section.id === 'c1')).toMatchObject({ note: '无此品种', rows: [] })
    const unmatched = dataWindowModel(input({ values: values({ compares: { c1: { close: null, precision: 4 } } }) }))
    expect(unmatched.sections.find((section) => section.id === 'c1')?.rows[0].text).toBe('—')
  })
})
