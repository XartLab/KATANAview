// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { ohlcvToBar } from '@katanaview/market/bars-standard'
import { type Bar } from '@katanaview/market/datafeed'
import { type HistoryChunkId } from '@katanaview/market/history-cache'
import type { RecordOf } from '@katanaview/market/wire/standard/records'
import { columnsToBars, createWarehouseBarStore } from './bars-store.ts'
import { columnsToRecords, packOhlcv, unpackOhlcvColumns } from './dbn.ts'
import { findGaps } from './gaps.ts'
import { filePath } from './layout.ts'
import { makeBars } from './test-support.ts'
import { openWarehouse, type Warehouse } from './warehouse.ts'

// 仓库接历史块缓存的那一层：列到 Bar 的转换与 fromFixed 逐位一致（含主动买入量）；装得下的进仓库、装不下的不存；坏帧不会当整块交出去；
// 没过完的最新一块走 refresh（Warehouse.update：只取缺的、最后一根被替换、不重复），有洞或装不下就回 null。

const T0 = Date.UTC(2026, 5, 1)
const DAY = 86_400_000
let root: string
let warehouse: Warehouse
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-bars-store-'))
  warehouse = await openWarehouse({ dir: join(root, 'warehouse') })
})
afterEach(async () => {
  await warehouse.close()
  await rm(root, { recursive: true, force: true })
})

const chunk = (extra: Partial<HistoryChunkId> = {}): HistoryChunkId => ({
  source: 'ashare',
  symbol: '600519.XSHG',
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
    records[0].x_buy_volume = 9_000_000_000_000_000_000n // 超过 2^53 的买入量
    records[1].x_buy_volume = 123_456_789n
    records[5].x_buy_volume = 0n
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
    const store = createWarehouseBarStore({ warehouse })
    const bars = dailyBars(28)
    await store.write(chunk(), bars)
    expect(await store.read(chunk())).toEqual(bars)
    expect((await warehouse.list()).map((s) => `${s.schema} ${s.instrument} ${s.source}`)).toEqual([
      'ohlcv-1d 600519.XSHG ashare',
    ])
  })

  it('交易日历上本来没有交易的段（A 股周末）回了空：记成确认无数据，读出来是空数组，缺口检测不报', async () => {
    const store = createWarehouseBarStore({ warehouse })
    const weekend = chunk({ start: Date.UTC(2026, 5, 6), end: Date.UTC(2026, 5, 8) })
    await store.write(weekend, [])
    expect(await store.read(weekend)).toEqual([])
    const series = { schema: 'ohlcv-1d' as const, instrument: '600519.XSHG' }
    expect(
      await findGaps(warehouse, series, {
        from: BigInt(weekend.start) * 1_000_000n,
        until: BigInt(weekend.end) * 1_000_000n,
        now: () => T0 + 60 * DAY,
      }),
    ).toEqual([])
  })

  it('日历说该有数据（A 股交易日）源却回了空：不记覆盖，读是 null，缺口检测仍报这一段（上游一次临时空应答不能永久当成已存）', async () => {
    const logs: string[] = []
    const store = createWarehouseBarStore({ warehouse, log: (m) => logs.push(m) })
    const from = BigInt(T0) * 1_000_000n
    const to = BigInt(T0 + 5 * DAY) * 1_000_000n // 6 月 1 日至 5 日，周一到周五
    await store.write(chunk({ end: T0 + 5 * DAY }), [])
    expect(await store.read(chunk({ end: T0 + 5 * DAY }))).toBeNull()
    expect(await warehouse.isCovered({ schema: 'ohlcv-1d', instrument: '600519.XSHG' }, from, to)).toBe(false)
    expect(logs.join('\n')).toContain('source-returned-empty')
    // 之后源有数据了：照常存、读得出
    await store.write(chunk({ end: T0 + 5 * DAY }), dailyBars(5))
    expect(await store.read(chunk({ end: T0 + 5 * DAY }))).toEqual(dailyBars(5))
  })

  it('没取过的块读是 null', async () => {
    const store = createWarehouseBarStore({ warehouse })
    expect(await store.read(chunk())).toBeNull()
    expect(await store.read(chunk({ interval: 'M5' }))).toBeNull() // 非标准周期永远不在仓库里
  })

  it('主动买入量（币安 K 线）进仓库、读回来逐项相等；有的根没有买入量就还是没有', async () => {
    const store = createWarehouseBarStore({ warehouse })
    const bars = dailyBars(28).map((bar, i) => (i % 5 === 3 ? bar : { ...bar, buyVolume: 40_000 + i * 1.5 }))
    await store.write(chunk({ symbol: 'BTCUSDT-PERP.BINANCE', source: 'binance' }), bars)
    const read = await store.read(chunk({ symbol: 'BTCUSDT-PERP.BINANCE', source: 'binance' }))
    expect(read).toEqual(bars)
    expect((read as Bar[]).map((bar) => bar.buyVolume === undefined)).toEqual(
      bars.map((bar) => bar.buyVolume === undefined),
    )
    expect((await warehouse.list()).map((s) => s.instrument)).toEqual(['BTCUSDT-PERP.BINANCE'])
  })

  it('装不下的不存（也不报错）：非标准周期、没登记的数据源、成交量为负、买入量比成交量还大、只读', async () => {
    const store = createWarehouseBarStore({ warehouse })
    await store.write(chunk({ interval: 'M5' }), dailyBars(3))
    await store.write(chunk({ symbol: 'AAPL.XXXX' }), dailyBars(3))
    await store.write(
      chunk(),
      dailyBars(3).map((b) => ({ ...b, volume: -1 })),
    )
    await store.write(
      chunk({ symbol: 'ETHUSDT.BINANCE' }),
      dailyBars(3).map((b) => ({ ...b, buyVolume: b.volume + 1 })),
    )
    expect(await warehouse.list()).toEqual([])
    const second = await openWarehouse({ dir: join(root, 'warehouse') }) // 同进程再开：拿不到锁，只读
    try {
      await createWarehouseBarStore({ warehouse: second }).write(chunk(), dailyBars(3))
    } finally {
      await second.close()
    }
    expect(await warehouse.list()).toEqual([])
  })

  it('读的时候发现坏帧：不把缺了一段的列当整块交出去，回 null 让上层重取', async () => {
    const store = createWarehouseBarStore({ warehouse })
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

describe('没过完的最新一块：refresh', () => {
  const NOW0 = T0 + 10 * DAY + 12 * 3_600_000 // 第 10 天中午：第 10 天那根没收完
  const latest = (extra: Partial<HistoryChunkId> = {}) => chunk({ end: T0 + 28 * DAY, ...extra })

  /** 假数据源：每天一根日线，close 是 100 + 第几天 + version（改 version 就是同一根的值变了），记下每次被问的区间。 */
  function upstream(now: () => number) {
    const state = { version: 0, asked: [] as [number, number][] }
    const fetch = async (start: number, end: number): Promise<Bar[]> => {
      state.asked.push([start, end])
      const out: Bar[] = []
      for (let time = Math.ceil(start / DAY) * DAY; time < end && time <= now(); time += DAY)
        out.push({
          time,
          open: 100,
          high: 200,
          low: 50,
          close: 100 + (time - T0) / DAY + state.version,
          volume: 1000 + (time - T0) / DAY,
        })
      return out
    }
    return { state, fetch }
  }
  const at = async (now: { value: number }) => {
    await warehouse.close()
    warehouse = await openWarehouse({ dir: join(root, 'warehouse'), now: () => now.value })
    return createWarehouseBarStore({ warehouse })
  }

  it('第一次取整块（从块头到现在）并存下来，最后一根存成暂定的；第二次只取缺的那一段，最后一根被替换、不重复', async () => {
    const clock = { value: NOW0 }
    const store = await at(clock)
    const { state, fetch } = upstream(() => clock.value)

    const first = await store.refresh!(latest(), fetch)
    expect(first).toHaveLength(11)
    expect(first!.at(-1)).toMatchObject({ time: T0 + 10 * DAY, close: 110 })
    expect(state.asked).toEqual([[T0, NOW0]])
    const series = { schema: 'ohlcv-1d' as const, instrument: '600519.XSHG' }
    expect(await warehouse.coverage(series)).toEqual([
      { from: BigInt(T0) * 1_000_000n, to: BigInt(T0 + 10 * DAY) * 1_000_000n },
    ])

    // 一天以后：第 10 天收完了（值变了），第 11 天是新的暂定根
    clock.value = T0 + 11 * DAY + 3_600_000
    state.version = 7
    const second = await at(clock)
    const again = await second.refresh!(latest(), fetch)
    expect(state.asked.at(-1)).toEqual([T0 + 10 * DAY, clock.value]) // 只问了缺的：从上次闭合覆盖的末尾起
    expect(again).toHaveLength(12)
    expect(again!.map((bar) => bar.time)).toEqual(Array.from({ length: 12 }, (_, i) => T0 + i * DAY))
    expect(again![10].close).toBe(110 + 7) // 被替换成收完的值
    expect(again![9].close).toBe(109) // 更早的没重取，还是原来的
    expect(again!.filter((bar) => bar.time === T0 + 10 * DAY)).toHaveLength(1) // 不重复
    expect(await warehouse.coverage(series)).toEqual([
      { from: BigInt(T0) * 1_000_000n, to: BigInt(T0 + 11 * DAY) * 1_000_000n },
    ])
  })

  it('仓库很久没更新：不为了接着取而补整段空白，只从这一块的开头取；更早的空白留作缺口', async () => {
    const clock = { value: T0 + 5 * DAY + 3_600_000 }
    let store = await at(clock)
    const early = upstream(() => clock.value)
    await store.refresh!(latest(), early.fetch)
    // 几个月以后（第 70 天）：最新一块是第 56 到 84 天
    clock.value = T0 + 70 * DAY + 3_600_000
    store = await at(clock)
    const { state, fetch } = upstream(() => clock.value)
    const bars = await store.refresh!(latest({ start: T0 + 56 * DAY, end: T0 + 84 * DAY }), fetch)
    expect(state.asked).toEqual([[T0 + 56 * DAY, clock.value]])
    expect(bars!.map((bar) => bar.time)).toEqual(Array.from({ length: 15 }, (_, i) => T0 + (56 + i) * DAY))
    const gaps = await findGaps(
      warehouse,
      { schema: 'ohlcv-1d', instrument: '600519.XSHG' },
      { now: () => clock.value, from: BigInt(T0) * 1_000_000n },
    )
    // 缺口按交易日算：6 月 6、7 日是周末，缺口从 6 月 8 日（T0 + 7 天）起；到 7 月 24 日（周五，T0 + 53 天）的末尾为止，7 月 25、26 日是周末
    expect(gaps).toEqual([{ from: BigInt(T0 + 7 * DAY) * 1_000_000n, to: BigInt(T0 + 54 * DAY) * 1_000_000n }])
  })

  it('这一块闭合的部分有洞：回 null（交给上层直接问数据源），洞留给回补', async () => {
    const clock = { value: NOW0 }
    const store = await at(clock)
    await warehouse.put({
      schema: 'ohlcv-1d',
      instrument: '600519.XSHG',
      source: 'ashare',
      records: [],
      from: BigInt(T0 + DAY) * 1_000_000n,
      to: BigInt(T0 + 2 * DAY) * 1_000_000n,
    })
    const { fetch } = upstream(() => clock.value)
    expect(await store.refresh!(latest(), fetch)).toBeNull()
  })

  it('同一块同时要：只取一次；装不下的序列记住了，下次不再白取', async () => {
    const clock = { value: NOW0 }
    const store = await at(clock)
    const { state, fetch } = upstream(() => clock.value)
    const [a, b] = await Promise.all([store.refresh!(latest(), fetch), store.refresh!(latest(), fetch)])
    expect(a).toEqual(b)
    expect(state.asked).toHaveLength(1)

    const odd = async () => [{ time: T0 + 10 * DAY, open: 1, high: 2, low: 1, close: 1.5, volume: -1 }]
    let asked = 0
    const counting = async (start: number, end: number) => {
      asked++
      return odd().then((bars) => (start < end ? bars : []))
    }
    const other = latest({ symbol: '000001.XSHE' })
    expect(await store.refresh!(other, counting)).toBeNull()
    expect(await store.refresh!(other, counting)).toBeNull()
    expect(asked).toBe(1)
  })

  it('数据源取失败：错误原样抛出，仓库不动', async () => {
    const clock = { value: NOW0 }
    const store = await at(clock)
    await expect(
      store.refresh!(latest(), async () => {
        throw new Error('断网了')
      }),
    ).rejects.toThrow('断网了')
    expect(await warehouse.list()).toEqual([])
  })

  it('只读、非标准周期：回 null，一次都不取', async () => {
    const clock = { value: NOW0 }
    const store = await at(clock)
    const never = async (): Promise<Bar[]> => {
      throw new Error('不该被问')
    }
    expect(await store.refresh!(latest({ interval: 'M5' }), never)).toBeNull()
    const second = await openWarehouse({ dir: join(root, 'warehouse') })
    try {
      expect(await createWarehouseBarStore({ warehouse: second }).refresh!(latest(), never)).toBeNull()
    } finally {
      await second.close()
    }
  })
})
