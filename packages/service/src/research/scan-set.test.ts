// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, describe, expect, it } from 'vite-plus/test'
import type { ScanBar, ScanMember } from './market-data.ts'
import { hasNativeEngine } from '@katanaview/data-engine'
import { basicsOf, scanSet } from './scan-set.ts'
import { createScriptRunner } from './script-runner.ts'

// 「对一个品种集合跑脚本，返回行」（#2170；M4 的算力入口）：并发取数、一个线程挨个跑脚本；一个成员取不到只让它自己那行写原因，脚本不过是整批不成立。
// 跑的是真的编译器与真的 Worker 线程。

const runner = createScriptRunner()
afterAll(() => runner.close())

const LAST_CLOSE = `
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
  out(0, close)
}`

const bar = (index: number, close: number): ScanBar => ({
  time: index * 86_400_000,
  open: close,
  high: close,
  low: close,
  close,
  volume: 100,
  amount: close * 100,
})
const job = { source: LAST_CLOSE, slots: 1, inputs: new Float64Array(0) }
const members = (count: number): ScanMember[] =>
  Array.from({ length: count }, (_, at) => ({ symbol: `S${at}`, name: `名${at}` }))

describe('scanSet', () => {
  it('每个成员一行（按名单的次序），最后两根的输出与最后一根的行情；前收没给就用上一根的收盘', async () => {
    const result = await scanSet({
      runner,
      job,
      members: members(3),
      load: async (member) => ({
        ok: true,
        bars: [bar(0, Number(member.symbol.slice(1)) + 1), bar(1, Number(member.symbol.slice(1)) + 2)],
      }),
    })
    expect(result.ok && result.rows).toMatchObject([
      { symbol: 'S0', name: '名0', values: [2], previous: [1], last: { close: 2, prevClose: 1, amount: 200 } },
      { symbol: 'S1', values: [3], previous: [2] },
      { symbol: 'S2', values: [4], previous: [3] },
    ])
  })

  it('取数的并发不超过上限；一个成员取不到（报错、没有 K 线、数据源说取不到）只让自己那行写原因', async () => {
    let flying = 0
    let peak = 0
    const result = await scanSet({
      runner,
      job,
      members: members(12),
      concurrency: 3,
      load: async (member) => {
        flying++
        peak = Math.max(peak, flying)
        await new Promise((resolve) => setTimeout(resolve, 5))
        flying--
        if (member.symbol === 'S1') throw new Error('上游超时')
        if (member.symbol === 'S2') return { ok: true, bars: [] }
        if (member.symbol === 'S3') return { ok: false, error: 'no_day', message: '这一天没有存档' }
        return { ok: true, bars: [bar(0, 1)] }
      },
    })
    expect(peak).toBe(3)
    const rows = result.ok ? result.rows : []
    expect(rows).toHaveLength(12)
    expect(rows[1]).toEqual({ symbol: 'S1', name: '名1', error: 'bars', message: '上游超时' })
    expect(rows[2]).toEqual({ symbol: 'S2', name: '名2', error: 'no_bars' })
    expect(rows[3]).toEqual({ symbol: 'S3', name: '名3', error: 'no_day', message: '这一天没有存档' })
    expect(rows.filter((row) => 'values' in row)).toHaveLength(9)
  })

  it('脚本编译不过：整批不成立，交回原因', async () => {
    const result = await scanSet({
      runner,
      job: { ...job, source: 'export function onBar(' },
      members: members(4),
      load: async () => ({ ok: true, bars: [bar(0, 1)] }),
    })
    expect(result.ok).toBe(false)
    expect(!result.ok && result.scriptError.length).toBeGreaterThan(0)
  })
})

describe('日线基础读数（#2846）', () => {
  const tenPercent = () => ({ percent: 10, tickSize: 0.01 })
  const day = (index: number, close: number, extra: Partial<ScanBar> = {}): ScanBar => ({
    ...bar(index, close),
    volume: 100 + index,
    ...extra,
  })
  const member = { symbol: '600001.XSHG', name: '甲' }

  it.skipIf(!hasNativeEngine())(
    '最后一根的 5、20 日涨幅、量比、RSI 与连板数；给了日线才算（basics 选项），没给不带 basics',
    async () => {
      // 21 根：前 19 根 10 元，后两根连续涨停 11、12.1。
      const bars = Array.from({ length: 19 }, (_, at) => day(at, 10)).concat([day(19, 11), day(20, 12.1)])
      const load = async () => ({ ok: true as const, bars })
      const daily = await scanSet({ runner, job, members: [member], load, basics: { limitRule: tenPercent } })
      const row = daily.ok ? daily.rows[0] : null
      expect(row && 'basics' in row && row.basics).toMatchObject({ limitStreak: 2, rsi14: expect.any(Number) })
      const basics = row && 'basics' in row ? row.basics! : null
      expect(basics?.momentum5).toBeCloseTo(0.21, 12)
      expect(basics?.momentum20).toBeCloseTo(0.21, 12)
      expect(basics?.volumeRatio5).toBeCloseTo(120 / ((115 + 116 + 117 + 118 + 119) / 5), 12)
      const minute = await scanSet({ runner, job, members: [member], load })
      expect(minute.ok && 'basics' in minute.rows[0]!).toBe(false)
    },
  )

  it.skipIf(!hasNativeEngine())('缺口（gapBefore）跨进窗口就没有数；不是 A 股没有连板数（null，不是 0）', () => {
    const bars = Array.from({ length: 25 }, (_, at) => day(at, 10 + at * 0.1, at === 22 ? { gapBefore: true } : {}))
    const basics = basicsOf(member, bars, null, () => null)
    expect(basics.momentum5).toBeNull()
    expect(basics.momentum20).toBeNull()
    expect(basics.volumeRatio5).toBeNull()
    // 缺口后只有 3 根，RSI 要 15 根。
    expect(basics.rsi14).toBeNull()
    expect(basics.limitStreak).toBeNull()
  })

  it('除权：用 K 线自带的交易所前收，除权那天不算成大跌、也不断掉连板', () => {
    // 第 2 根 10 送 10（参考价 5），收 5.5 是涨停。
    const bars = [day(0, 9.09), day(1, 10, { prevClose: 9.09 }), day(2, 5.5, { prevClose: 5 })]
    const basics = basicsOf(member, bars, 5, tenPercent)
    expect(basics.limitStreak).toBe(2)
  })
})
