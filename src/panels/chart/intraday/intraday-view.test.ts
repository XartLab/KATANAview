// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../../i18n/i18n'
import type { DaySummary } from './intraday-days'
import { intradayCaption, isIntradayMode, type IntradayView } from './intraday-view'

beforeAll(() => activateLocale('zh-CN'))

// 分时图头的读数（K16）：纵轴基准写明是谁的昨收，看不全写只取到几日。

const summary = (date: string, prevClose: number | null): DaySummary => ({
  date,
  first: 0,
  last: 0,
  prevClose,
  close: 10,
  change: null,
})
const view = (patch: Partial<IntradayView>): IntradayView => ({
  wanted: 1,
  target: null,
  days: [],
  dates: ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'],
  latest: true,
  barsBase: null,
  precision: null,
  base: null,
  short: null,
  limit: null,
  loading: false,
  earliest: '2026-12-01',
  prev: undefined,
  next: undefined,
  ...patch,
})

describe('分时模式', () => {
  it('基线图勾了昨收为基准才算', () => {
    expect(isIntradayMode({ chartType: 'baseline', baselineAtPrevClose: true })).toBe(true)
    expect(isIntradayMode({ chartType: 'baseline', baselineAtPrevClose: false })).toBe(false)
    expect(isIntradayMode({ chartType: 'line', baselineAtPrevClose: true })).toBe(false)
  })
})

describe('图头读数', () => {
  it('单日今天：行情里的昨收', () => {
    const caption = intradayCaption(view({ days: [summary('2026-12-04', 9.9)], base: { price: 9.9, official: true } }))
    expect(caption).toEqual(['基准：昨收 9.9'])
  })

  it('查停牌还是缺数时（取的是日线）：图头不说在补分钟线', () => {
    const limit = { title: '12-03 没有分钟线', detail: '正在查是停牌还是缺数' }
    expect(intradayCaption(view({ target: '2026-12-03', loading: true, limit }))).toEqual([])
  })

  it('单日往日：写出是哪天的收盘', () => {
    const caption = intradayCaption(
      view({ days: [summary('2026-12-03', 11)], latest: false, base: { price: 11, official: false } }),
    )
    expect(caption).toEqual(['基准：昨收 11（12-02 收盘）'])
  })

  it('多日：首日昨收，加只取到几日的说明', () => {
    const caption = intradayCaption(
      view({
        wanted: 5,
        days: [summary('2026-12-02', 10), summary('2026-12-03', 11), summary('2026-12-04', 9.9)],
        base: { price: 10, official: false },
        precision: 2,
        short: '只取到 3 日：数据源最早只到 12-01 周二',
      }),
    )
    expect(caption).toEqual(['基准：首日昨收 10.00（12-01 收盘）', '只取到 3 日：数据源最早只到 12-01 周二'])
  })

  it('首日之前没有柱：说没有昨收', () => {
    const caption = intradayCaption(view({ days: [summary('2026-12-01', null)] }))
    expect(caption[0]).toContain('没有昨收')
  })
})
