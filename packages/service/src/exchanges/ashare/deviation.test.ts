// SPDX-License-Identifier: AGPL-3.0-only
import { previousTradingDay } from '@katanaview/market/rules'
import { WireError } from '@katanaview/market/wire/protocol'
import { describe, expect, it } from 'vite-plus/test'
import type { Matrix, Series } from './day-bars-calc.ts'
import { createDeviation } from './deviation.ts'

function calendar(end: string, n: number): string[] {
  const out = [end]
  while (out.length < n) out.unshift(previousTradingDay(out[0]!, 'cn'))
  return out
}

/** 每天涨 change%（起点 10 元）的一只票。 */
function series(ref: string, change: number, n: number): Series {
  const blank = () => new Float64Array(n)
  const out: Series = { ref, name: ref, open: blank(), high: blank(), close: blank(), prev: blank(), amount: blank() }
  let price = 10
  for (let at = 0; at < n; at++) {
    out.prev[at] = price
    price *= 1 + change / 100
    out.close[at] = price
    out.high[at] = price
    out.open[at] = out.prev[at]!
    out.amount[at] = 1e8
  }
  return out
}

function matrix(n: number): Matrix {
  const days = calendar('2026-12-04', n)
  return { calendar: days, stored: days.map(() => true), series: [series('605990.XSHG', 8, n)] }
}

describe('cn.deviation 的取数', () => {
  it('基准一份矩阵只取一次；首选指数取不到时用回退的', async () => {
    const m = matrix(5)
    const asked: string[] = []
    const deviation = createDeviation({
      matrixAt: async () => ({ matrix: m, end: m.calendar.length - 1 }),
      indexChanges: async (ref) => {
        asked.push(ref)
        if (ref === '000002.XSHG') throw new Error('down')
        return new Map(m.calendar.map((date) => [date, 1]))
      },
    })
    const first = await deviation.query(undefined)
    await deviation.query(undefined)
    expect(asked.filter((ref) => ref === '000001.XSHG')).toHaveLength(1)
    expect(first.rows[0]).toMatchObject({
      symbol: '605990.XSHG',
      benchmark: '000001.XSHG',
      dev3: 21,
      status: 'triggered',
    })
  })

  it('部分基准取不到：下一次查询重取失败的那几只（#2660 评审），上游恢复后就有数', async () => {
    const m = matrix(5)
    let up = false
    const asked: string[] = []
    const deviation = createDeviation({
      matrixAt: async () => ({ matrix: m, end: m.calendar.length - 1 }),
      indexChanges: async (ref) => {
        asked.push(ref)
        if (!up && ref !== '899050.BJSE') throw new Error('down')
        return new Map(m.calendar.map((date) => [date, 1]))
      },
    })
    // 只有北证50：沪主板的票没有基准，一个窗口都算不出来。
    await expect(deviation.query(undefined)).rejects.toMatchObject({ reason: { code: 'not_ready' } })
    const first = asked.length
    up = true
    const table = await deviation.query(undefined)
    expect(asked.length).toBeGreaterThan(first)
    // 取到过的不重取。
    expect(asked.filter((ref) => ref === '899050.BJSE')).toHaveLength(1)
    expect(table.rows[0]).toMatchObject({ benchmark: '000002.XSHG', status: 'triggered' })
  })

  it('基准全取不到写原因，不当 0；下一次再取', async () => {
    const m = matrix(5)
    let calls = 0
    const deviation = createDeviation({
      matrixAt: async () => ({ matrix: m, end: m.calendar.length - 1 }),
      indexChanges: async () => {
        calls++
        throw new Error('down')
      },
    })
    await expect(deviation.query(undefined)).rejects.toBeInstanceOf(WireError)
    const before = calls
    await expect(deviation.query(undefined)).rejects.toBeInstanceOf(WireError)
    expect(calls).toBeGreaterThan(before)
  })

  it('存档不够 3 天：not_ready，不回空表', async () => {
    const m = matrix(2)
    const deviation = createDeviation({
      matrixAt: async () => ({ matrix: m, end: m.calendar.length - 1 }),
      indexChanges: async () => new Map(m.calendar.map((date) => [date, 0])),
    })
    await expect(deviation.query(undefined)).rejects.toMatchObject({ reason: { code: 'not_ready' } })
  })
})
