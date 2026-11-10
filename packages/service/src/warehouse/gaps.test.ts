// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { auditRows, calendarOfInstrument, expectedDays, expectedRowsPerDay, findGaps } from './gaps.ts'
import { MS, makeBars } from './test-support.ts'
import { openWarehouse, type Warehouse } from './warehouse.ts'

// 缺口检测（#1623 验收）：手造缺几天的样本。2026-06 的日历：6 月 1 日周一；6 月 19 日（周五）端午休市（上证公告〔2026〕22 号，rules-cn.ts 里的 2026 年表）。

const A = '600519.XSHG'
const BTC = 'BTCUSDT.BINANCE'
const day = (d: number) => BigInt(Date.UTC(2026, 5, d)) * MS
const NOW = Date.UTC(2026, 5, 30, 12)
let root: string
let warehouse: Warehouse
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-gaps-'))
  warehouse = await openWarehouse({ dir: join(root, 'warehouse') })
})
afterEach(async () => {
  await warehouse.close()
  await rm(root, { recursive: true, force: true })
})

/** 给 [from, to) 里的每个交易日写一根日线并记覆盖（跳过 skip 里的日子，这些日子就是缺口）。 */
async function fillDaily(instrument: string, from: number, to: number, skip: number[] = []) {
  for (let d = from; d < to; d++) {
    if (skip.includes(d)) continue
    const weekday = new Date(Date.UTC(2026, 5, d)).getUTCDay()
    const open = calendarOfInstrument(instrument) === 'cn' ? weekday !== 0 && weekday !== 6 && d !== 19 : true
    await warehouse.put({
      schema: 'ohlcv-1d',
      instrument,
      source: 'test',
      records: open ? makeBars('ohlcv-1d', instrument, Date.UTC(2026, 5, d), 1, d) : [],
      from: day(d),
      to: day(d + 1),
    })
  }
}
const iso = (ns: bigint) => new Date(Number(ns / MS)).toISOString().slice(0, 10)
const describeGaps = (gaps: { from: bigint; to: bigint }[]) => gaps.map((g) => `${iso(g.from)}..${iso(g.to)}`)

describe('日历', () => {
  it('A 股三所用 cn 日历，其余 7×24', () => {
    expect(calendarOfInstrument(A)).toBe('cn')
    expect(calendarOfInstrument('000001.XSHE')).toBe('cn')
    expect(calendarOfInstrument('920992.BJSE')).toBe('cn')
    expect(calendarOfInstrument(BTC)).toBe('24x7')
  })

  it('应有的日子：跳过周末与休市日', () => {
    const days = expectedDays('cn', day(15), day(23)).map(iso)
    expect(days).toEqual(['2026-06-15', '2026-06-16', '2026-06-17', '2026-06-18', '2026-06-22']) // 19 日端午、20、21 日周末
    expect(expectedDays('24x7', day(15), day(18))).toHaveLength(3)
  })

  it('每个交易日应有的根数', () => {
    expect(expectedRowsPerDay('ohlcv-1d', 'cn')).toBe(1)
    expect(expectedRowsPerDay('ohlcv-1m', 'cn')).toBe(240)
    expect(expectedRowsPerDay('ohlcv-1m', '24x7')).toBe(1440)
    expect(expectedRowsPerDay('ohlcv-1h', '24x7')).toBe(24)
    expect(expectedRowsPerDay('ohlcv-1h', 'cn')).toBeUndefined()
  })
})

describe('缺口', () => {
  const series = { schema: 'ohlcv-1d' as const, instrument: A }
  const options = { now: () => NOW }

  it('A 股：缺的交易日列成缺口，周末与休市日不算，中间只隔着不开市日子的并成一个', async () => {
    // 2026-06-01..29 都灌，缺 3（周三）、9、10（周二三）、18（周四）、22（周一）；18 与 22 之间隔着 19 日休市和周末
    await fillDaily(A, 1, 30, [3, 9, 10, 18, 22])
    expect(describeGaps(await findGaps(warehouse, series, options))).toEqual([
      '2026-06-03..2026-06-04',
      '2026-06-09..2026-06-11',
      '2026-06-18..2026-06-23',
    ])
  })

  it('没有缺口时是空的；「取过但没有数据」的休市日不是缺口', async () => {
    await fillDaily(A, 1, 30)
    expect(await findGaps(warehouse, series, options)).toEqual([])
  })

  it('末尾还没取到的日子也是缺口（取到 6 月 24 日，查到 29 日）', async () => {
    await fillDaily(A, 1, 25)
    expect(describeGaps(await findGaps(warehouse, series, options))).toEqual(['2026-06-25..2026-06-30'])
  })

  it('加密：每天都应有，周末缺了就是缺口', async () => {
    await fillDaily(BTC, 1, 30, [6, 7])
    expect(describeGaps(await findGaps(warehouse, { ...series, instrument: BTC }, options))).toEqual([
      '2026-06-06..2026-06-08',
    ])
  })

  it('没有任何覆盖又没给起点：没法知道从哪儿查，返回空', async () => {
    expect(await findGaps(warehouse, series, options)).toEqual([])
  })

  it('当天还没定下来的不算缺口（查到墙钟减 settle 取整到日）', async () => {
    await fillDaily(A, 1, 29)
    const gaps = await findGaps(warehouse, series, { now: () => Date.UTC(2026, 5, 29, 0, 1) }) // 29 日零点过 1 分钟：28 日才算过完
    expect(gaps).toEqual([])
  })
})

describe('体检（根数）', () => {
  it('已覆盖的交易日里根数不够的列出来，够的不列', async () => {
    const series = { schema: 'ohlcv-1m' as const, instrument: A }
    for (const [d, rows] of [
      [1, 240],
      [2, 100], // 少了
      [3, 240],
    ] as const)
      await warehouse.put({
        ...series,
        source: 'test',
        records: makeBars('ohlcv-1m', A, Date.UTC(2026, 5, d) + 90 * 60_000, rows, d),
        from: day(d),
        to: day(d + 1),
      })
    const short = await auditRows(warehouse, series, { now: () => NOW, until: day(4) })
    expect(short.map((s) => [iso(s.day), s.have, s.expect])).toEqual([['2026-06-02', 100, 240]])
  })
})
