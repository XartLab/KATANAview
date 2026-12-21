// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync } from 'node:fs'
import { nativeModulePath } from '@katanaview/data-engine'
import { querySimCnSignals } from '@katanaview/market/sim'
import { describe, expect, it } from 'vite-plus/test'
import { querySimCnCycle } from './sim-ashare-cycle.ts'
import { createAshareUniverse } from './sim-ashare-universe.ts'

// 同一块看板里的数要对得上：涨停池、涨跌分布、情绪周期、日线梯队、个股的日 K 与分钟 K 都出自同一个模拟市场。原生模块没编时跳过。
const built = existsSync(nativeModulePath())
const DATE = '2026-12-17'
const now = Date.parse('2026-12-18T09:00:00Z')
const clock = { now: () => now }
const signal = new AbortController().signal

describe.skipIf(!built)('模拟全市场：各处的数一致', () => {
  const universe = createAshareUniverse()

  it('涨停池、涨跌分布、情绪周期、日线梯队的涨停只数一样', async () => {
    const limitUp = universe.poolRows('cn.limitUp', DATE)
    expect(limitUp.length).toBeGreaterThan(0)
    expect(universe.breadthRow(DATE).limitUp).toBe(limitUp.length)
    const phase = (await querySimCnCycle(clock, 'cn.marketPhase', { date: DATE, days: 1 })).rows[0]!
    expect(Number(phase.firstBoard) + Number(phase.ge2)).toBe(limitUp.length)
    const ladder = await querySimCnCycle(clock, 'cn.limitLadder', { date: DATE })
    expect(ladder.rows.filter((row) => row.status === 'limit_up')).toHaveLength(limitUp.length)
  })

  it('涨停池里的票：日 K 收在涨停价，分钟 K 收在日 K 的收盘', async () => {
    const feed = universe.feed(clock)
    for (const row of universe.poolRows('cn.limitUp', DATE).slice(0, 5)) {
      const symbol = String(row.symbol)
      const days = await feed.getBars({ symbol, interval: 'D', limit: 3, signal })
      const day = days.find((bar) => bar.time === Date.parse(`${DATE}T00:00:00Z`))!
      expect(day.close).toBe(row.price)
      const minutes = await feed.getBars({
        symbol,
        interval: 'M1',
        start: Date.parse(`${DATE}T00:00:00Z`),
        end: Date.parse(`${DATE}T23:59:00Z`),
        limit: 300,
        signal,
      })
      expect(minutes).toHaveLength(240)
      expect(minutes.at(-1)!.close).toBe(day.close)
      expect(Math.max(...minutes.map((bar) => bar.high))).toBe(day.high)
    }
  })

  it('目录里有五千只，模拟行情原来那几只也在、用同一个代码', () => {
    const refs = universe.instruments().map((item) => item.ref)
    expect(refs).toHaveLength(5000)
    expect(refs).toContain('605990.XSHG')
    expect(universe.quote('605990.XSHG', now)?.prevClose).toBeGreaterThan(0)
  })

  const signalsAt = async (time: string) => {
    const table = await querySimCnSignals(
      { now: () => Date.parse(`${DATE}T${time}:00+08:00`) },
      'cn.intradaySignals',
      {},
      universe,
    )
    return (signal: string) => table.rows.filter((row) => String(row.signals).split(',').includes(signal))
  }

  it('盘中异动收盘时的涨停、炸板、跌停只数跟池子一样；新高新低、放量都有票', async () => {
    const hits = await signalsAt('15:01')
    expect(hits('limitUp')).toHaveLength(universe.poolRows('cn.limitUp', DATE).length)
    expect(hits('broken')).toHaveLength(universe.poolRows('cn.broken', DATE).length)
    expect(hits('limitDown')).toHaveLength(universe.poolRows('cn.limitDown', DATE).length)
    for (const signal of ['newHigh', 'newLow', 'volumeSurge']) expect(hits(signal).length).toBeGreaterThan(0)
  })

  it('盘中只看得到此刻为止的高低：开盘十分钟，还没摸过涨停的不算炸板', async () => {
    const early = await signalsAt('09:35')
    expect(early('broken').length).toBeLessThan(universe.poolRows('cn.broken', DATE).length)
    const row = universe.snapshotRows(Date.parse(`${DATE}T09:35:00+08:00`))
    for (const { last, high, low } of row) {
      expect(Number(last)).toBeLessThanOrEqual(Number(high))
      expect(Number(last)).toBeGreaterThanOrEqual(Number(low))
    }
  })

  it('5 分钟涨速：全市场五千只都有数', async () => {
    const clock = { now: () => Date.parse(`${DATE}T10:42:00+08:00`) }
    const table = await querySimCnSignals(clock, 'cn.speed', {}, universe)
    expect(table.rows).toHaveLength(5000)
    expect(table.rows.every((row) => typeof row.speed === 'number' && row.sampleMinutes === 5)).toBe(true)
  })
})
