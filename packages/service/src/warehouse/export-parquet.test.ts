// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parquetReadObjects } from 'hyparquet'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { exportParquet } from './export-parquet.ts'
import { MS, makeBars } from './test-support.ts'
import { openWarehouse, type Warehouse } from './warehouse.ts'

// Parquet 导出（#1623）：用 hyparquet（读）把导出的文件读回来，逐列与仓库里的记录相等；只导出 [start, end) 的；只读仓库也能导。

const ID = '600519.XSHG'
const T0 = Date.UTC(2026, 5, 1)
let root: string
let warehouse: Warehouse
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-parquet-'))
  warehouse = await openWarehouse({ dir: join(root, 'warehouse') })
})
afterEach(async () => {
  await warehouse.close()
  await rm(root, { recursive: true, force: true })
})

describe('Parquet 导出', () => {
  it('读回来逐列相等（含 1e-9 定点的价格、带小数位的成交量）', async () => {
    const bars = makeBars('ohlcv-1h', 'BTCUSDT.BINANCE', T0, 30, 5, 1n)
    bars[3].volume = 1_234_500_000n // 1.2345
    await warehouse.put({
      schema: 'ohlcv-1h',
      instrument: 'BTCUSDT.BINANCE',
      source: 'test',
      records: bars,
      from: BigInt(T0) * MS,
      to: BigInt(T0 + 30 * 3_600_000) * MS,
    })
    const path = join(root, 'btc.parquet')
    const result = await exportParquet(
      warehouse,
      { schema: 'ohlcv-1h', instrument: 'BTCUSDT.BINANCE' },
      { start: 0n, end: BigInt(T0 + 86_400_000 * 9) * MS },
      path,
    )
    expect(result.rows).toBe(30)
    const rows = await parquetReadObjects({ file: (await readFile(path)).buffer as ArrayBuffer })
    expect(rows).toHaveLength(30)
    expect(rows.map((r) => r.ts_event)).toEqual(bars.map((b) => b.hd.ts_event))
    expect(rows.map((r) => r.close)).toEqual(bars.map((b) => (b as { close: bigint }).close))
    const decimals = rows[3].qty_decimals as number
    expect(BigInt(rows[3].volume as bigint) * 10n ** BigInt(9 - decimals)).toBe(1_234_500_000n)
    expect(await readdir(root)).not.toContain(expect.stringMatching(/\.tmp$/))
  })

  it('只导出 [start, end) 里的；空区间导出 0 行的合法文件', async () => {
    await warehouse.put({
      schema: 'ohlcv-1d',
      instrument: ID,
      source: 'test',
      records: makeBars('ohlcv-1d', ID, T0, 10, 2),
      from: BigInt(T0) * MS,
      to: BigInt(T0 + 10 * 86_400_000) * MS,
    })
    const series = { schema: 'ohlcv-1d' as const, instrument: ID }
    const some = join(root, 'some.parquet')
    expect(
      (
        await exportParquet(
          warehouse,
          series,
          { start: BigInt(T0 + 2 * 86_400_000) * MS, end: BigInt(T0 + 5 * 86_400_000) * MS },
          some,
        )
      ).rows,
    ).toBe(3)
    const none = join(root, 'none.parquet')
    expect((await exportParquet(warehouse, series, { start: 0n, end: 1n }, none)).rows).toBe(0)
    expect(await parquetReadObjects({ file: (await readFile(none)).buffer as ArrayBuffer })).toEqual([])
  })
})
