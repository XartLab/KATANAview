// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import type { RecordOf } from '@katanaview/market/wire/standard/records'
import { DAY_MS, MS, makeBars } from './test-support.ts'
import { openWarehouse, type Warehouse } from './warehouse.ts'

// 读路径的性能门限（#1623 验收，协调者 2026-11-06 定）：5 年 1 分钟线 291,600 根（每个交易日 240 根，固定种子的合成数据），
// 快路径 readColumns 整段读与读其中一天。门限 = #1621 的实测放宽到 3 倍：整段 45.2 ms → 135 ms，一天 3.6 ms → 10.8 ms
// （#1621 的环境：2 核虚拟机、Node 22.23.4、热读；它测的是单文件 291,600 根，这里按年分区是 5 个文件，多出来的是 5 次打开与索引扫描）。
// 门限放 3 倍是给共享的 CI 机器留余量，不是目标；真数字看 PR 里的实测。每项先热身 1 次，取 7 次的中位数（explain-the-number：单次计时噪声大）。

const ID = '600519.XSHG'
const DAYS = 1215
const WHOLE_LIMIT_MS = 135
const ONE_DAY_LIMIT_MS = 10.8

let root: string
let warehouse: Warehouse
let start: number
let end: number

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-warehouse-perf-'))
  warehouse = await openWarehouse({ dir: join(root, 'warehouse') })
  // 从 2021-01-04 起的交易日（周一至周五），每天 240 根
  const byYear = new Map<number, RecordOf<'ohlcv-1m'>[]>()
  start = Date.UTC(2021, 0, 4)
  let day = start
  for (let d = 0; d < DAYS;) {
    const weekday = new Date(day).getUTCDay()
    if (weekday !== 0 && weekday !== 6) {
      const year = new Date(day).getUTCFullYear()
      const rows = byYear.get(year) ?? []
      rows.push(...(makeBars('ohlcv-1m', ID, day + 90 * 60_000, 240, d + 1) as RecordOf<'ohlcv-1m'>[]))
      byYear.set(year, rows)
      d++
    }
    end = day + DAY_MS
    day += DAY_MS
  }
  for (const [year, rows] of byYear) {
    const from = BigInt(Date.UTC(year, 0, 1)) * MS
    const to = BigInt(Date.UTC(year + 1, 0, 1)) * MS
    await warehouse.put({ schema: 'ohlcv-1m', instrument: ID, source: 'test', records: rows, from, to })
  }
}, 120_000)

afterAll(async () => {
  await warehouse.close()
  await rm(root, { recursive: true, force: true })
})

async function median(run: () => Promise<unknown>): Promise<number> {
  await run()
  const times: number[] = []
  for (let i = 0; i < 7; i++) {
    const at = performance.now()
    await run()
    times.push(performance.now() - at)
  }
  return times.sort((a, b) => a - b)[3]
}

describe('读性能（快路径，列式）', () => {
  it('5 年 1 分钟线整段读：行数对、耗时在门限内', async () => {
    const query = { schema: 'ohlcv-1m' as const, instrument: ID, start: 0n, end: BigInt(end) * MS }
    expect((await warehouse.readColumns(query)).rows).toBe(DAYS * 240)
    const ms = await median(() => warehouse.readColumns(query))
    console.log(`整段读 ${DAYS * 240} 根：中位数 ${ms.toFixed(1)} ms（门限 ${WHOLE_LIMIT_MS} ms）`)
    expect(ms).toBeLessThan(WHOLE_LIMIT_MS)
  })

  it('读其中一天：240 根、耗时在门限内', async () => {
    const day = start + 400 * DAY_MS // 周一起的第 400 天，仍在有数据的范围里
    const query = {
      schema: 'ohlcv-1m' as const,
      instrument: ID,
      start: BigInt(day) * MS,
      end: BigInt(day + DAY_MS) * MS,
    }
    const rows = (await warehouse.readColumns(query)).rows
    expect([0, 240]).toContain(rows) // 周末那天没有数据
    const weekday = new Date(day).getUTCDay()
    const target = weekday === 0 || weekday === 6 ? day + 2 * DAY_MS : day
    const q = { ...query, start: BigInt(target) * MS, end: BigInt(target + DAY_MS) * MS }
    expect((await warehouse.readColumns(q)).rows).toBe(240)
    const ms = await median(() => warehouse.readColumns(q))
    console.log(`读一天：中位数 ${ms.toFixed(2)} ms（门限 ${ONE_DAY_LIMIT_MS} ms）`)
    expect(ms).toBeLessThan(ONE_DAY_LIMIT_MS)
  })
})
