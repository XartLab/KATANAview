// SPDX-License-Identifier: AGPL-3.0-only
// 复盘四段读数的金样例（#2977）：cn-recap-periods.vectors.json 由 packages/market/scripts/cn_recap_periods_reference.py（照口径另写的 Python 参考实现）
// 读 cn-recap-periods-scenario.json 跑出；这里把同一批分钟点喂给 TS 实现，逐位对上（toEqual，不放容差）。
// 重跑：在仓库根目录 `python3 packages/market/scripts/cn_recap_periods_reference.py`，再 `pnpm exec vp fmt` 那个 JSON（格式化只改换行），再跑这个测试。
import { describe, expect, it } from 'vite-plus/test'
import type { DatasetRow } from './wire/dataset'
import {
  RECAP_BODY,
  RECAP_FLOOR,
  RECAP_NARROW,
  RECAP_SESSION,
  recapClosed,
  recapIndexRows,
  recapPeriods,
  recapTableDate,
  type RecapPoint,
} from './cn-recap-periods'
import vectors from './cn-recap-periods.vectors.json'

type Row = [string, number | null, number | null, number | null]
const points = (rows: readonly (readonly unknown[])[]): RecapPoint[] =>
  (rows as readonly Row[]).map(([clock, price, changePercent, cumAmount]) => ({
    clock,
    price,
    changePercent,
    cumAmount,
  }))
const byName = (name: string) => vectors.cases.find((item) => item.name === name)!

describe('四段读数的金样例（Python 参考实现跑出）', () => {
  it('两边的阈值是同一组', () => {
    expect(vectors.thresholds).toEqual({ floor: RECAP_FLOOR, nu: RECAP_NARROW, body: RECAP_BODY })
  })

  it.each(vectors.cases)('$name：四段与全天的数、形态、缺口都和参考实现一致', (expected) => {
    expect(recapPeriods(points(expected.points), expected.closed)).toEqual(expected.recap)
  })
})

describe('口径的几条要点（单独写出来好读）', () => {
  const read = (name: string) => {
    const item = byName(name)
    return recapPeriods(points(item.points), item.closed)
  }

  it('一天 242 个分钟点，四段的点数加起来也是 242', () => {
    expect(RECAP_SESSION).toHaveLength(242)
    expect(read('shapes').periods.map((period) => period.present)).toEqual([31, 90, 91, 30])
  })

  it('四段涨跌首尾相接（下午从 11:30 起），加起来就是收盘减开盘', () => {
    const recap = read('real-000001.XSHG-20261218')
    const sum = recap.periods.reduce((total, period) => total + period.change!, 0)
    expect(sum).toBeCloseTo(recap.drift!, 10)
    expect(recap.periods[2].start?.clock).toBe('11:30')
    expect(recap.periods.reduce((total, period) => total + period.share!, 0)).toBeCloseTo(1, 10)
  })

  it('每段各一个形态：冲高回落、单边下行、探底回升、单边上行；高开低走', () => {
    const recap = read('shapes')
    expect(recap.periods.map((period) => period.shape)).toEqual(['spikeFade', 'down', 'dipRecover', 'up'])
    expect(recap.phrase).toEqual({ gap: 'high', drift: 'down' })
  })

  it('段界那一分钟缺了：段尾照实到 11:20，成交额不分（不插值、不挪给邻段）', () => {
    const recap = read('gap-boundary')
    const [, morning, afternoon] = recap.periods
    expect(morning.end?.clock).toBe('11:20')
    expect(morning.gaps).toEqual([{ from: '11:21', to: '11:30', count: 10 }])
    expect(morning.amount).toBeNull()
    expect(afternoon.start?.clock).toBe('13:00')
    expect(afternoon.amount).toBeNull()
  })

  it('段里中间缺一截：列出缺口，成交额照算（两头都在）', () => {
    const morning = read('gap-inner').periods[1]
    expect(morning.gaps).toEqual([{ from: '10:31', to: '10:45', count: 15 }])
    expect(morning.present).toBe(75)
    expect(morning.share).not.toBeNull()
  })

  it('午间取数：下午与尾盘还没到（pending，不是缺）；占比按到现在的成交额', () => {
    const recap = read('live-morning')
    expect(recap.periods.map((period) => period.state)).toEqual(['done', 'done', 'pending', 'pending'])
    expect(recap.periods[0].share! + recap.periods[1].share!).toBeCloseTo(1, 10)
  })

  it('收了盘却只有上午（停牌）：下午与尾盘是缺；没有 15:00，不给收盘、占比与一句话', () => {
    const recap = read('halt-afternoon')
    expect(recap.periods.map((period) => period.state)).toEqual(['done', 'done', 'missing', 'missing'])
    expect(recap.close).toBeNull()
    expect(recap.phrase).toBeNull()
    expect(recap.periods.every((period) => period.share === null)).toBe(true)
  })

  it('一字（全天一个价）：每段窄幅，一句话是一字；平盘与涨停分开', () => {
    expect(read('flat').phrase).toEqual({ gap: 'flat', drift: 'still' })
    expect(read('limit-one-price').phrase).toEqual({ gap: 'high', drift: 'still' })
    expect(read('limit-rush').periods.map((period) => period.shape)).toEqual(['up', 'narrow', 'narrow', 'narrow'])
  })

  it('全天振幅不到门槛：每段都是窄幅震荡', () => {
    expect(read('tiny').periods.every((period) => period.shape === 'narrow')).toBe(true)
  })
})

describe('cn.intraday 的行 → 三个指数', () => {
  const BEIJING = 8 * 3_600_000
  const rowsOf = (symbol: string, name: string, date: string, rows: readonly (readonly unknown[])[]): DatasetRow[] =>
    points(rows).map((point) => ({
      symbol,
      name,
      time: Date.parse(`${date}T${point.clock}:00Z`) - BEIJING,
      clock: point.clock,
      price: point.price,
      changePercent: point.changePercent,
      cumAmount: point.cumAmount,
      prevCumAmount: null,
    }))

  it('按请求的次序各算一份，表里没有的指数不给；日子取北京时间', () => {
    const sh = byName('real-000001.XSHG-20261218')
    const sz = byName('real-399001.XSHE-20261218')
    const rows = [
      ...rowsOf('399001.XSHE', '深证成指', '2026-12-18', sz.points),
      ...rowsOf('000001.XSHG', '上证指数', '2026-12-18', sh.points),
    ]
    const out = recapIndexRows(rows, ['000001.XSHG', '399001.XSHE', '399006.XSHE'], () => true)
    expect(out.map((item) => [item.symbol, item.name, item.date])).toEqual([
      ['000001.XSHG', '上证指数', '2026-12-18'],
      ['399001.XSHE', '深证成指', '2026-12-18'],
    ])
    expect(out[0].recap).toEqual(sh.recap)
  })

  it('混了两天只取最新那一天', () => {
    const sh = byName('real-000001.XSHG-20261218')
    const rows = [
      ...rowsOf('000001.XSHG', '上证指数', '2026-12-17', byName('real-000001.XSHG-20261217').points),
      ...rowsOf('000001.XSHG', '上证指数', '2026-12-18', sh.points),
    ]
    const [only] = recapIndexRows(rows, ['000001.XSHG'], () => true)
    expect(only.date).toBe('2026-12-18')
    expect(only.recap).toEqual(sh.recap)
  })

  it('表是哪一天：行里最新的北京日子；没有行是 null', () => {
    const rows = rowsOf('000001.XSHG', '上证指数', '2026-12-17', byName('real-000001.XSHG-20261217').points)
    expect(recapTableDate(rows)).toBe('2026-12-17')
    expect(recapTableDate([])).toBeNull()
  })

  it('收盘时刻：北京 15:00 起算收盘', () => {
    const at = (clock: string) => Date.parse(`2026-12-18T${clock}:00Z`) - BEIJING
    expect(recapClosed('2026-12-18', at('14:59'))).toBe(false)
    expect(recapClosed('2026-12-18', at('15:00'))).toBe(true)
  })
})
