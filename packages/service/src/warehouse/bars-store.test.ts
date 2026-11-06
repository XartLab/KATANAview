// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { ohlcvToBar, type Bar, type HistoryChunkId, type HistoryStore } from '@katanaview/market'
import type { RecordOf } from '@katanaview/market/wire'
import { columnsToBars, createWarehouseBarStore } from './bars-store.ts'
import { columnsToRecords, packOhlcv, unpackOhlcvColumns } from './dbn.ts'
import { filePath } from './layout.ts'
import { makeBars } from './test-support.ts'
import { openWarehouse, type Warehouse } from './warehouse.ts'

// 仓库接历史块缓存的那一层：列到 Bar 的转换与 fromFixed 逐位一致；装得下的进仓库、装不下的交旧缓存；坏帧不会当整块交出去。

const T0 = Date.UTC(2026, 5, 1)
const DAY = 86_400_000
let root: string
let warehouse: Warehouse
let legacyCalls: string[]
const legacy: HistoryStore = {
  async read(id) {
    legacyCalls.push(`read ${id.interval}`)
    return null
  },
  async write(id) {
    legacyCalls.push(`write ${id.interval}`)
  },
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-bars-store-'))
  warehouse = await openWarehouse({ dir: join(root, 'warehouse') })
  legacyCalls = []
})
afterEach(async () => {
  await warehouse.close()
  await rm(root, { recursive: true, force: true })
})

const chunk = (extra: Partial<HistoryChunkId> = {}): HistoryChunkId => ({
  source: 'ashare',
  symbol: '600519@sse',
  dataset: 'bars',
  interval: 'D',
  start: T0,
  end: T0 + 28 * DAY,
  ...extra,
})
const dailyBars = (count: number): Bar[] =>
  Array.from({ length: count }, (_, i) => ({
    time: T0 + i * DAY,
    open: 1500.5 + i,
    high: 1520.25 + i,
    low: 1490.01,
    close: 1510.1 + i,
    volume: 123_456 + i,
  }))

describe('列换成 K 线', () => {
  it('与 fromFixed 逐位一致：各种小数位数、大成交量（超过 2^53 的 u64）、大价格', () => {
    const records = makeBars('ohlcv-1m', '600519.XSHG', T0, 200, 8, 1n) as RecordOf<'ohlcv-1m'>[]
    records[0].volume = 10_000_000_000_000_000_000n // 1e10 个，9 位小数落盘是 1e19，超过 2^53 走 bigint 的分支
    records[1].volume = 123_456_789n
    records[2].volume = 7_000_000_000n
    records[3].open = 9_000_000_000_000_000_000n // 价格 9e9，定点超过 2^53
    records[3].high = 9_000_000_000_000_000_001n
    records[3].close = 9_000_000_000_000_000_002n
    records[4].low = 1n
    const decimals = 9
    const columns = unpackOhlcvColumns('ohlcv-1m', packOhlcv('ohlcv-1m', records, decimals), decimals)
    expect(columnsToBars(columns)).toEqual(columnsToRecords('ohlcv-1m', '600519.XSHG', columns).map(ohlcvToBar))
  })

  it('小数位数不同的两帧拼在一起，各行用各自的刻度', () => {
    const [a] = makeBars('ohlcv-1m', 'X.SIM', T0, 1, 1, 1n) as RecordOf<'ohlcv-1m'>[]
    a.volume = 1_500_000_000n
    const columns = unpackOhlcvColumns('ohlcv-1m', packOhlcv('ohlcv-1m', [a], 1), 1)
    expect(columnsToBars(columns)[0].volume).toBe(1.5)
  })
})

describe('块的读写', () => {
  it('装得下的进仓库，读回来逐项相等', async () => {
    const store = createWarehouseBarStore({ warehouse, legacy })
    const bars = dailyBars(28)
    await store.write(chunk(), bars)
    expect(await store.read(chunk())).toEqual(bars)
    expect(legacyCalls).toEqual([])
    expect((await warehouse.list()).map((s) => `${s.schema} ${s.instrument} ${s.source}`)).toEqual([
      'ohlcv-1d 600519.XSHG ashare',
    ])
  })

  it('取过但这段没有数据（停牌、新股之前）：读出来是空数组，不是 null', async () => {
    const store = createWarehouseBarStore({ warehouse, legacy })
    await store.write(chunk(), [])
    expect(await store.read(chunk())).toEqual([])
  })

  it('没取过的块读是 null，并且先问了旧缓存', async () => {
    const store = createWarehouseBarStore({ warehouse, legacy })
    expect(await store.read(chunk())).toBeNull()
    expect(legacyCalls).toEqual(['read D'])
  })

  it('装不下的走旧缓存：带主动买入量、非标准周期、没登记的数据源、只读', async () => {
    const store = createWarehouseBarStore({ warehouse, legacy })
    await store.write(
      chunk({ symbol: 'BTCUSDT@binance' }),
      dailyBars(3).map((b) => ({ ...b, buyVolume: 1 })),
    )
    await store.write(chunk({ interval: 'M5' }), dailyBars(3))
    await store.write(chunk({ symbol: 'AAPL@nasdaq' }), dailyBars(3))
    expect(legacyCalls).toEqual(['write D', 'write M5', 'write D'])
    expect(await warehouse.list()).toEqual([])
    const second = await openWarehouse({ dir: join(root, 'warehouse') }) // 同进程再开：拿不到锁，只读
    try {
      await createWarehouseBarStore({ warehouse: second, legacy }).write(chunk(), dailyBars(3))
      expect(legacyCalls.at(-1)).toBe('write D')
    } finally {
      await second.close()
    }
  })

  it('读的时候发现坏帧：不把缺了一段的列当整块交出去，回 null 让上层重取', async () => {
    const store = createWarehouseBarStore({ warehouse, legacy })
    await store.write(chunk(), dailyBars(28))
    const path = filePath(join(root, 'warehouse'), 'ohlcv-1d', '600519.XSHG', 'all')
    const bytes = await readFile(path)
    bytes[bytes.length - 10] ^= 0x01
    await writeFile(path, bytes)
    expect(await store.read(chunk())).toBeNull()
    // 重取并写回以后又读得到
    await store.write(chunk(), dailyBars(28))
    expect(await store.read(chunk())).toEqual(dailyBars(28))
  })
})
