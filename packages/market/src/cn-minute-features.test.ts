// SPDX-License-Identifier: AGPL-3.0-only
// 盘中分钟特征与条件上升沿的金样例（#3043）：cn-minute-features.vectors.json 由 packages/market/scripts/cn_minute_features_reference.py
// 直接调 tick-stock-panel e86be45 的 build_feature_frame 跑出（TSP 的口径），我们有意不同的几格（开盘 30 分钟按钟点、距涨跌停）由脚本按我们的口径另算。
// 这里把同一份分钟 K 喂给 TS 实现，逐位对上（toEqual，不放容差）。重跑：`python3 packages/market/scripts/cn_minute_features_reference.py <TSP 目录>`，
// 再 `pnpm exec vp fmt packages/market/src/cn-minute-features.vectors.json`。
import { describe, expect, it } from 'vite-plus/test'
import {
  barOpenTime,
  completedBars,
  dayCoverage,
  MINUTE_FEATURES,
  mergeAuction,
  minuteFeatures,
  SESSION_CLOCKS,
  type MinuteBar,
  type MinuteDay,
  type MinuteFeatureRow,
} from './cn-minute-features'
import { conditionHits, type MinuteCondition } from './cn-minute-replay'
import vectors from './cn-minute-features.vectors.json'

type Cell = string | number | null
type Case = {
  name: string
  why: string
  symbol: string
  date: string
  prevClose: number
  limitUp: number
  limitDown: number
  bars: Cell[][]
  rows: Cell[][]
  open30Differs: { clock: string; tsp: Record<string, number | null> }[]
  triggers: { condition: MinuteCondition; hits: { clock: string; value: number | null; prev: number | null }[] }[]
}

const cases = vectors.cases as unknown as Case[]

function barOf(cells: Cell[]): MinuteBar {
  const get = (key: string) => cells[vectors.barColumns.indexOf(key)]
  return {
    clock: get('clock') as string,
    open: get('open') as number,
    high: get('high') as number,
    low: get('low') as number,
    close: get('close') as number,
    volume: get('volume') as number,
    amount: get('amount') as number | null,
  }
}

const rowOf = (cells: Cell[]) =>
  Object.fromEntries(vectors.rowColumns.map((key, index) => [key, cells[index]])) as MinuteFeatureRow

const dayOf = (c: Case): MinuteDay => ({
  symbol: c.symbol,
  date: c.date,
  prevClose: c.prevClose,
  limitUp: c.limitUp,
  limitDown: c.limitDown,
  bars: c.bars.map(barOf),
})

describe('分钟特征的金样例（TSP 原函数跑出）', () => {
  it('列名就是我们的特征（再加钟点）', () => {
    expect(vectors.rowColumns).toEqual(['clock', ...MINUTE_FEATURES])
  })

  it.each(cases.map((c) => [c.name, c] as const))('%s：逐分钟的读数和参考实现逐位一致', (_name, c) => {
    expect(minuteFeatures(dayOf(c))).toEqual(c.rows.map(rowOf))
  })

  it.each(cases.map((c) => [c.name, c] as const))('%s：每个条件的上升沿和参考实现一致', (_name, c) => {
    const rows = minuteFeatures(dayOf(c))
    for (const expected of c.triggers)
      expect(
        conditionHits(rows, expected.condition).map(({ clock, value, prev }) => ({ clock, value, prev })),
        JSON.stringify(expected.condition),
      ).toEqual(expected.hits)
  })

  it('缺分钟那天开盘 30 分钟跟 TSP 不同（我们按钟点，TSP 按上午第 30 根），其余各天一样', () => {
    const gaps = cases.find((c) => c.name === 'gaps')!
    expect(gaps.open30Differs.length).toBeGreaterThan(0)
    // TSP 的第 30 根落在 10:00 以后：10:01 起我们已经有值，TSP 还是 null。
    expect(gaps.open30Differs[0]).toMatchObject({ clock: '10:01', tsp: { open30HighDist: null, open30LowDist: null } })
    for (const c of cases.filter((one) => one.name !== 'gaps')) expect(c.open30Differs, c.name).toEqual([])
  })
})

describe('口径的几条要点（单独写出来好读）', () => {
  const normal = dayOf(cases.find((c) => c.name === 'normal')!)

  it('开盘竞价并进 09:31：开盘价取竞价的、收盘取 09:31 的，量额相加；一天 240 根', () => {
    const merged = mergeAuction(normal.bars)
    expect(merged).toHaveLength(240)
    expect(merged[0]).toMatchObject({
      clock: '09:31',
      open: normal.bars[0].open,
      close: normal.bars[1].close,
      volume: normal.bars[0].volume + normal.bars[1].volume,
    })
    expect(merged.map((bar) => bar.clock)).toEqual(SESSION_CLOCKS)
  })

  it('09:31 还没走完时只有竞价那一点：没有读数，不拿竞价那一点单独当一根', () => {
    expect(mergeAuction(normal.bars.slice(0, 1))).toEqual([])
    expect(minuteFeatures({ ...normal, bars: normal.bars.slice(0, 1) })).toEqual([])
  })

  it('放量比不跨午休：下午第一根的 1 分钟放量比是 null（本时段还不满两个窗口）', () => {
    const rows = minuteFeatures(normal)
    const afternoon = rows.findIndex((row) => row.clock === '13:01')
    expect(rows[afternoon].volRatio1).toBeNull()
    expect(rows[afternoon + 1].volRatio1).not.toBeNull()
    expect(rows[afternoon + 9].volRatio5).not.toBeNull()
    expect(rows[afternoon + 8].volRatio5).toBeNull()
  })

  it('只在走完的一分钟判：09:35:59 时 09:36 那一根还在走，不算', () => {
    const at = barOpenTime(normal.date, '09:36') + 59_000
    expect(completedBars(normal.date, normal.bars, at).at(-1)?.clock).toBe('09:35')
    expect(completedBars(normal.date, normal.bars, at + 1_000).at(-1)?.clock).toBe('09:36')
  })

  it('柱的开盘时刻是收盘钟点减一分钟（北京时间）', () => {
    expect(new Date(barOpenTime('2026-12-22', '09:31')).toISOString()).toBe('2026-12-22T01:30:00.000Z')
  })
})

describe('覆盖情况', () => {
  const of = (name: string) => dayOf(cases.find((c) => c.name === name)!)

  it('普通日：240 根都在，没有问题', () => {
    expect(dayCoverage(of('normal'))).toEqual({
      expected: 240,
      present: 240,
      missing: 0,
      firstMissing: null,
      oneWord: null,
      issues: [],
      usable: true,
    })
  })

  it('停牌：交易日一根柱也没有，不能用', () => {
    expect(dayCoverage(of('suspended'))).toMatchObject({ present: 0, issues: ['suspended'], usable: false })
  })

  it('一字板：标出涨停一字，照算', () => {
    const day = of('one-word')
    expect(dayCoverage(day, '10:15')).toMatchObject({ oneWord: 'up', usable: true })
    expect(dayCoverage(day, '10:15').issues).toContain('oneWord')
  })

  it('半天市：只有下午有柱，上午不算缺分钟', () => {
    const day = of('half-day')
    const coverage = dayCoverage(day, '13:50')
    expect(coverage.issues).toEqual(['halfDay'])
    expect(coverage.missing).toBe(0)
  })

  it('缺分钟：数出少了几分钟和第一处缺口，量不补零', () => {
    const coverage = dayCoverage(of('gaps'), '13:30')
    // 样例只留到 10:30 与 13:01–13:30（金样例的大小）：10:31–11:30 的 60 分钟也算缺，加上故意挖掉的 11 分钟。
    expect(coverage).toMatchObject({ missing: 71, firstMissing: '09:52', usable: true })
    expect(coverage.issues).toEqual(['gaps'])
  })

  it('北交所没有成交额：标出来，分时均价是 null', () => {
    const day = of('no-amount')
    expect(dayCoverage(day, '10:20').issues).toEqual(['noAmount'])
    expect(minuteFeatures(day).every((row) => row.vwap === null)).toBe(true)
  })

  it('盘中只数到走完的那一分钟；数据源没从开盘给起的一天不能用', () => {
    expect(dayCoverage(of('partial'), '10:15')).toMatchObject({ expected: 45, present: 45, missing: 0 })
    expect(dayCoverage({ ...of('normal'), truncated: true })).toMatchObject({ usable: false, issues: ['truncated'] })
  })

  it('只有每分钟收盘价的一天标 closeOnly', () => {
    expect(dayCoverage({ ...of('normal'), ohlc: false }).issues).toEqual(['closeOnly'])
  })
})
