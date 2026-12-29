// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, stat, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import type { RecordOf } from '@katanaview/market/wire/standard/records'
import { BUY_ABSENT, INDEX_FRAME_LEN } from './dbn.ts'
import { filePath } from './layout.ts'
import { MS, DAY_MS, makeBars } from './test-support.ts'
import { openWarehouse, WarehouseVersionError, type Warehouse } from './warehouse.ts'

// 仓库的核心语义（#1623 验收）：读写往返、灌两次不变、增量更新替换最后一根、残尾截回、坏帧丢掉、进程锁、版本不认识就拒绝。

const ID = '600519.XSHG'
const T0 = Date.UTC(2026, 5, 1) // 2026-06-01 周一，UTC 零点
let root: string
let open: Warehouse[]
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-warehouse-'))
  open = []
})
afterEach(async () => {
  await Promise.all(open.map((w) => w.close()))
  await rm(root, { recursive: true, force: true })
})
const dir = () => join(root, 'warehouse')
const openAt = async (now = () => T0 + 400 * DAY_MS) => {
  const warehouse = await openWarehouse({ dir: dir(), now })
  open.push(warehouse)
  return warehouse
}
const ns = (ms: number) => BigInt(ms) * MS
const digest = async (path: string) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex')

describe('读写往返', () => {
  it('1 分钟线跨年写进去再读出来逐项相等（按年分区，两个文件）', async () => {
    const w = await openAt()
    const start = Date.UTC(2026, 11, 31, 22, 0)
    const bars = makeBars('ohlcv-1m', ID, start, 180) // 跨 2027-01-01
    await w.put({
      schema: 'ohlcv-1m',
      instrument: ID,
      source: 'test',
      records: bars,
      from: ns(start),
      to: ns(start + 180 * 60_000),
    })
    const names = await readdir(dirname(filePath(dir(), 'ohlcv-1m', ID, 'x')))
    expect(names.sort()).toEqual(['2026.dbn.zst', '2027.dbn.zst'])
    const got = await w.read({ schema: 'ohlcv-1m', instrument: ID, start: ns(start), end: ns(start + 180 * 60_000) })
    expect(got).toEqual(bars)
  })

  it('按时间段读只给 [start, end) 里的', async () => {
    const w = await openAt()
    const bars = makeBars('ohlcv-1m', ID, T0, 300)
    await w.put({
      schema: 'ohlcv-1m',
      instrument: ID,
      source: 'test',
      records: bars,
      from: ns(T0),
      to: ns(T0 + 300 * 60_000),
    })
    const got = await w.read({
      schema: 'ohlcv-1m',
      instrument: ID,
      start: ns(T0 + 60 * 60_000),
      end: ns(T0 + 120 * 60_000),
    })
    expect(got).toEqual(bars.slice(60, 120))
  })

  it('列式的快路径给 TypedArray，和记录一致', async () => {
    const w = await openAt()
    const bars = makeBars('ohlcv-1d', ID, T0, 10)
    await w.put({
      schema: 'ohlcv-1d',
      instrument: ID,
      source: 'test',
      records: bars,
      from: ns(T0),
      to: ns(T0 + 10 * DAY_MS),
    })
    const columns = await w.readColumns({ schema: 'ohlcv-1d', instrument: ID, start: 0n, end: ns(T0 + 20 * DAY_MS) })
    expect(columns.ts).toBeInstanceOf(BigInt64Array)
    expect(columns.rows).toBe(10)
    expect(columns.close[3]).toBe(bars[3].close)
    expect(columns.ts[9]).toBe(bars[9].hd.ts_event)
  })

  it('加密的小数数量：按数据需要的小数位落盘，读出来逐位相等；刻度写进帧索引', async () => {
    const w = await openAt()
    const bars = makeBars('ohlcv-1h', 'BTCUSDT.BINANCE', T0, 5, 7, 1n)
    bars[2].volume = 123_456_789n // 0.123456789
    await w.put({
      schema: 'ohlcv-1h',
      instrument: 'BTCUSDT.BINANCE',
      source: 'test',
      records: bars,
      from: ns(T0),
      to: ns(T0 + 5 * 3_600_000),
    })
    const got = await w.read({ schema: 'ohlcv-1h', instrument: 'BTCUSDT.BINANCE', start: 0n, end: ns(T0 + DAY_MS) })
    expect(got.map((r) => r.volume)).toEqual(bars.map((r) => r.volume))
  })

  it('数量超出 u64 报错，不截断', async () => {
    const w = await openAt()
    const bars = makeBars('ohlcv-1d', 'SHIB.BINANCE', T0, 1, 3, 1n)
    bars[0].volume = 2n ** 64n * 1_000_000_000n // 比 u64 大，且整数股也放不下（0 位小数时 2^64 × 1e9 / 1e9）
    bars[0].volume += 1n // 逼出 9 位小数，再超 u64
    await expect(
      w.put({
        schema: 'ohlcv-1d',
        instrument: 'SHIB.BINANCE',
        source: 'test',
        records: bars,
        from: ns(T0),
        to: ns(T0 + DAY_MS),
      }),
    ).rejects.toThrow(/out of range/)
    expect(await readdir(join(dir(), 'data')).then((n) => n.includes('ohlcv-1d'))).toBe(false)
  })
})

describe('覆盖区间', () => {
  it('没有数据的区间也能记「取过」（节假日一个 0 行的帧）', async () => {
    const w = await openAt()
    const series = { schema: 'ohlcv-1d' as const, instrument: ID }
    await w.put({ ...series, source: 'test', records: [], from: ns(T0), to: ns(T0 + 3 * DAY_MS) })
    expect(await w.isCovered(series, ns(T0), ns(T0 + 3 * DAY_MS))).toBe(true)
    expect(await w.isCovered(series, ns(T0), ns(T0 + 4 * DAY_MS))).toBe(false)
    expect(await w.read({ ...series, start: 0n, end: ns(T0 + 9 * DAY_MS) })).toEqual([])
  })

  it('相邻的帧并成一个区间', async () => {
    const w = await openAt()
    const series = { schema: 'ohlcv-1d' as const, instrument: ID }
    await w.put({ ...series, source: 'test', records: [], from: ns(T0), to: ns(T0 + DAY_MS) })
    await w.put({ ...series, source: 'test', records: [], from: ns(T0 + DAY_MS), to: ns(T0 + 2 * DAY_MS) })
    expect(await w.coverage(series)).toEqual([{ from: ns(T0), to: ns(T0 + 2 * DAY_MS) }])
  })
})

describe('灌两次不变', () => {
  it('同一段再灌一遍：文件逐字节不变、读出来一样', async () => {
    const w = await openAt()
    const bars = makeBars('ohlcv-1m', ID, T0, 240)
    const input = {
      schema: 'ohlcv-1m' as const,
      instrument: ID,
      source: 'test',
      records: bars,
      from: ns(T0),
      to: ns(T0 + 240 * 60_000),
    }
    expect((await w.put(input)).written).toBe(true)
    const path = filePath(dir(), 'ohlcv-1m', ID, '2026')
    const before = await digest(path)
    expect((await w.put(input)).written).toBe(false)
    expect(await digest(path)).toBe(before)
    expect(await w.read({ schema: 'ohlcv-1m', instrument: ID, start: 0n, end: ns(T0 + DAY_MS) })).toEqual(bars)
  })

  it('覆盖有重叠时后灌的替换先灌的，读出来每个时间点一条', async () => {
    const w = await openAt()
    const first = makeBars('ohlcv-1m', ID, T0, 100, 1)
    const second = makeBars('ohlcv-1m', ID, T0 + 50 * 60_000, 100, 2)
    await w.put({
      schema: 'ohlcv-1m',
      instrument: ID,
      source: 'a',
      records: first,
      from: ns(T0),
      to: ns(T0 + 100 * 60_000),
    })
    await w.put({
      schema: 'ohlcv-1m',
      instrument: ID,
      source: 'b',
      records: second,
      from: ns(T0 + 50 * 60_000),
      to: ns(T0 + 150 * 60_000),
    })
    const got = await w.read({ schema: 'ohlcv-1m', instrument: ID, start: 0n, end: ns(T0 + DAY_MS) })
    expect(got).toEqual([...first.slice(0, 50), ...second])
  })
})

describe('增量更新：替换最后一根', () => {
  const series = { schema: 'ohlcv-1m' as const, instrument: ID, source: 'test' }
  /** 从 T0 起每分钟一根，close 随 version 变，用来看「最后一根被换成新的」。 */
  const feed = (version: number) => async (from: bigint, to: bigint) =>
    makeBars('ohlcv-1m', ID, T0, 10_000, 5)
      .filter((r) => r.hd.ts_event >= from && r.hd.ts_event < to)
      .map((r) => ({ ...r, close: r.close + BigInt(version) }))

  it('没收完的最后一根暂存，下次更新换成收完的，不重复', async () => {
    let clock = T0 + 10 * 60_000 + 30_000 // 第 10 根（10:00）刚开 30 秒
    const w = await openAt(() => clock)
    const first = await w.update({ ...series, start: ns(T0), fetch: feed(0), settleMs: 0 })
    expect(first.to).toBe(ns(clock))
    let got = await w.read({ schema: 'ohlcv-1m', instrument: ID, start: 0n, end: ns(T0 + DAY_MS) })
    expect(got).toHaveLength(11) // 第 0 到 10 根，第 10 根没收完
    const partial = got[10].close

    clock = T0 + 15 * 60_000 + 30_000
    const second = await w.update({ ...series, fetch: feed(1), settleMs: 0 })
    expect(second.replacedOpen).toBe(true)
    got = await w.read({ schema: 'ohlcv-1m', instrument: ID, start: 0n, end: ns(T0 + DAY_MS) })
    expect(got).toHaveLength(16)
    expect(new Set(got.map((r) => r.hd.ts_event)).size).toBe(16)
    expect(got[10].close).toBe(partial + 1n) // 第 10 根换成了第二次取到的
    // 覆盖只到收完的那一根之后：第 15 根还没收完，不算覆盖
    expect(await w.coverage(series)).toEqual([{ from: ns(T0), to: ns(T0 + 15 * 60_000) }])
  })

  it('取失败时文件原样不动', async () => {
    let clock = T0 + 10 * 60_000 + 30_000
    const w = await openAt(() => clock)
    await w.update({ ...series, start: ns(T0), fetch: feed(0), settleMs: 0 })
    const path = filePath(dir(), 'ohlcv-1m', ID, '2026')
    const before = await digest(path)
    clock += 5 * 60_000
    await expect(
      w.update({
        ...series,
        fetch: async () => {
          throw new Error('上游挂了')
        },
        settleMs: 0,
      }),
    ).rejects.toThrow('上游挂了')
    expect(await digest(path)).toBe(before)
  })

  it('仓库里没有这个序列又没给起点：报错', async () => {
    const w = await openAt()
    await expect(w.update({ ...series, fetch: feed(0) })).rejects.toThrow(/no start/)
  })
})

describe('主动买入量（x_buy_volume，扩展帧）', () => {
  const series = { schema: 'ohlcv-1m' as const, instrument: ID }
  const day = (n: number) => T0 + n * DAY_MS
  const putDay = (w: Warehouse, n: number, withBuy: boolean) =>
    w.put({
      ...series,
      source: 'test',
      records: makeBars('ohlcv-1m', ID, day(n), 240, n + 1, 1_000_000_000n, withBuy),
      from: ns(day(n)),
      to: ns(day(n + 1)),
    })
  const read = (w: Warehouse) => w.read({ ...series, start: 0n, end: ns(day(9)) })

  it('写进去读回来逐项相等；列式读到 buy 列；有的帧带有的帧不带，不带的行读回来是没有', async () => {
    const w = await openAt()
    await putDay(w, 0, false)
    await putDay(w, 1, true)
    const want = [
      ...makeBars('ohlcv-1m', ID, day(0), 240, 1),
      ...makeBars('ohlcv-1m', ID, day(1), 240, 2, 1_000_000_000n, true),
    ]
    expect(await read(w)).toEqual(want)
    const columns = await w.readColumns({ ...series, start: 0n, end: ns(day(9)) })
    expect(columns.buy?.length).toBe(480)
    expect(columns.buy!.subarray(0, 240).every((value) => value === BUY_ABSENT)).toBe(true)
    // 只读不带买入量的那一天：没有 buy 列
    expect((await w.readColumns({ ...series, start: 0n, end: ns(day(1)) })).buy).toBeUndefined()
  })

  it('追加被杀留下的残尾落在扩展帧里：读照常（那一帧不算），下次写之前截回最后一个完整帧', async () => {
    const w = await openAt()
    await putDay(w, 0, true)
    const path = filePath(dir(), 'ohlcv-1m', ID, '2026')
    const good = await readFile(path)
    await putDay(w, 1, true)
    const full = await readFile(path)
    // 扩展帧在整帧的最后：从尾巴往里切 1、8、9、40 字节，都落在扩展帧里
    for (const cut of [1, 8, 9, 40]) {
      await writeFile(path, full.subarray(0, full.length - cut))
      expect(await read(w)).toEqual(makeBars('ohlcv-1m', ID, day(0), 240, 1, 1_000_000_000n, true))
      expect(await w.isCovered(series, ns(day(1)), ns(day(2)))).toBe(false)
      await putDay(w, 1, true)
      expect(await readFile(path)).toEqual(full)
      await truncate(path, good.length)
    }
  })

  it('扩展帧里翻一位：校验抓到，这一帧被丢掉、覆盖变缺口，别的帧照读', async () => {
    const w = await openAt()
    await putDay(w, 0, true)
    await putDay(w, 1, true)
    const path = filePath(dir(), 'ohlcv-1m', ID, '2026')
    const bytes = await readFile(path)
    bytes[bytes.length - 20] ^= 0x01 // 第二帧的扩展帧里
    await writeFile(path, bytes)
    expect(await read(w)).toEqual(makeBars('ohlcv-1m', ID, day(0), 240, 1, 1_000_000_000n, true))
    expect(await w.isCovered(series, ns(day(1)), ns(day(2)))).toBe(false)
    expect(await w.isCovered(series, ns(day(0)), ns(day(1)))).toBe(true)
  })

  it('买入量的小数位数也算进数量刻度（比成交量细时整帧加细，不截断）', async () => {
    const w = await openAt()
    const [bar] = makeBars('ohlcv-1m', ID, day(0), 1, 1) as RecordOf<'ohlcv-1m'>[]
    bar.volume = 10_000_000_000n
    bar.x_buy_volume = 1_234_567_890n // 1.23456789，比成交量（整数）细
    await w.put({ ...series, source: 'test', records: [bar], from: ns(day(0)), to: ns(day(1)) })
    expect(await read(w)).toEqual([bar])
  })
})

describe('update 的 floor', () => {
  it('仓库的闭合覆盖早于 floor：从 floor 起取，更早的空白不补（留作缺口）', async () => {
    const series = { schema: 'ohlcv-1m' as const, instrument: ID, source: 'test' }
    const feed = async (from: bigint, to: bigint) =>
      makeBars('ohlcv-1m', ID, T0, 10_000, 5).filter((r) => r.hd.ts_event >= from && r.hd.ts_event < to)
    let clock = T0 + 10 * 60_000
    const w = await openAt(() => clock)
    await w.update({ ...series, start: ns(T0), fetch: feed, settleMs: 0 })
    clock = T0 + 3 * 60 * 60_000
    const asked: [bigint, bigint][] = []
    const result = await w.update({
      ...series,
      floor: ns(T0 + 2 * 60 * 60_000),
      fetch: (from, to) => {
        asked.push([from, to])
        return feed(from, to)
      },
      settleMs: 0,
    })
    expect(asked).toEqual([[ns(T0 + 2 * 60 * 60_000), ns(clock)]])
    expect(result.settled).toBe(ns(clock))
    expect(await w.coverage(series)).toEqual([
      { from: ns(T0), to: ns(T0 + 10 * 60_000) },
      { from: ns(T0 + 2 * 60 * 60_000), to: ns(clock) },
    ])
  })
})

describe('update 取到 0 行', () => {
  const series = { schema: 'ohlcv-1m' as const, instrument: ID, source: 'test' }
  const none = async () => []

  it('A 股交易日取到 0 行：不记覆盖（缺口还在，下次再从原处取）', async () => {
    const clock = T0 + 5 * 60 * 60_000 // 周一 05:00 UTC
    const w = await openAt(() => clock)
    const result = await w.update({ ...series, start: ns(T0), fetch: none, settleMs: 0 })
    expect(result.fetched).toBe(0)
    expect(await w.coverage(series)).toEqual([])
    expect(await w.isCovered(series, ns(T0), ns(clock))).toBe(false)
  })

  it('A 股周末（日历上没有交易）取到 0 行：记成确认无数据的覆盖', async () => {
    const sat = Date.UTC(2026, 5, 6)
    const clock = Date.UTC(2026, 5, 7, 12) // 周日中午
    const w = await openAt(() => clock)
    await w.update({ ...series, start: ns(sat), fetch: none, settleMs: 0 })
    expect(await w.coverage(series)).toEqual([{ from: ns(sat), to: ns(clock) }])
  })

  it('加密 7×24 取到 0 行：不记覆盖（每天都应该有数据）', async () => {
    const crypto = { schema: 'ohlcv-1m' as const, instrument: 'BTCUSDT.BINANCE', source: 'test' }
    const sat = Date.UTC(2026, 5, 6)
    const w = await openAt(() => Date.UTC(2026, 5, 7, 12))
    await w.update({ ...crypto, start: ns(sat), fetch: none, settleMs: 0 })
    expect(await w.coverage(crypto)).toEqual([])
  })
})

describe('崩溃与损坏', () => {
  const series = { schema: 'ohlcv-1m' as const, instrument: ID }
  const day = (n: number) => T0 + n * DAY_MS
  const putDay = (w: Warehouse, n: number, seed = n + 1) =>
    w.put({
      ...series,
      source: 'test',
      records: makeBars('ohlcv-1m', ID, day(n), 240, seed),
      from: ns(day(n)),
      to: ns(day(n + 1)),
    })

  it('追加被杀留下的残尾：读照常，下次写之前截回最后一个完整帧（每个截断点都试）', async () => {
    const w = await openAt()
    await putDay(w, 0)
    const path = filePath(dir(), 'ohlcv-1m', ID, '2026')
    const good = await readFile(path)
    await putDay(w, 1)
    const full = await readFile(path)
    expect(full.length).toBeGreaterThan(good.length)
    // 残尾的每个长度（头 12 字节以内、索引帧中间、数据帧中间）；太多点就隔着取，头尾必取
    const cuts = [
      ...new Set([
        1,
        5,
        12,
        40,
        INDEX_FRAME_LEN - 1,
        INDEX_FRAME_LEN,
        INDEX_FRAME_LEN + 1,
        200,
        full.length - good.length - 1,
      ]),
    ].filter((n) => n > 0 && n < full.length - good.length)
    for (const cut of cuts) {
      await writeFile(path, full.subarray(0, good.length + cut))
      expect(await w.read({ ...series, start: 0n, end: ns(day(5)) })).toEqual(makeBars('ohlcv-1m', ID, day(0), 240, 1))
      expect(await w.isCovered(series, ns(day(1)), ns(day(2)))).toBe(false)
      await putDay(w, 1)
      expect(await w.isCovered(series, ns(day(0)), ns(day(2)))).toBe(true)
      expect(await readFile(path)).toEqual(full)
      await truncate(path, good.length) // 回到起点再试下一个长度
    }
  })

  it('残尾比接上去的新帧长时，多出来的字节也被截掉（不截就留下读不懂的尾巴，整个文件被隔离）', async () => {
    const w = await openAt()
    await putDay(w, 0)
    const path = filePath(dir(), 'ohlcv-1m', ID, '2026')
    const good = await readFile(path)
    await putDay(w, 1)
    const full = await readFile(path)
    await writeFile(path, full.subarray(0, full.length - 10)) // 数据帧尾部被切掉 10 字节，残尾远比下面一帧「0 行覆盖帧」（INDEX_FRAME_LEN 字节）长
    await w.put({ ...series, source: 'test', records: [], from: ns(day(1)), to: ns(day(2)) })
    expect((await readFile(path)).length).toBe(good.length + INDEX_FRAME_LEN)
    expect(await w.isCovered(series, ns(day(0)), ns(day(2)))).toBe(true)
    expect((await readdir(dirname(path))).filter((n) => n.includes('.corrupt-'))).toEqual([])
  })

  it('文件尾多了读不懂的字节（不是残尾）：整个文件隔离，区间当缺口', async () => {
    const w = await openAt()
    await putDay(w, 0)
    const path = filePath(dir(), 'ohlcv-1m', ID, '2026')
    await appendFile(path, Buffer.alloc(200, 0x41))
    expect(await w.read({ ...series, start: 0n, end: ns(day(5)) })).toHaveLength(240) // 能读的部分照读
    await putDay(w, 1) // 写之前隔离坏文件，重新开始
    const files = await readdir(dirname(filePath(dir(), 'ohlcv-1m', ID, 'x')))
    expect(files.some((n) => n.includes('.corrupt-'))).toBe(true)
    expect(await w.isCovered(series, ns(day(0)), ns(day(1)))).toBe(false)
    expect(await w.isCovered(series, ns(day(1)), ns(day(2)))).toBe(true)
  })

  it('数据帧里翻一位：校验抓到，丢掉这一帧，对应的区间变成缺口，别的帧不受影响', async () => {
    const w = await openAt()
    await putDay(w, 0)
    await putDay(w, 1)
    const path = filePath(dir(), 'ohlcv-1m', ID, '2026')
    const bytes = await readFile(path)
    // 第二帧的数据在文件后半段，翻靠近文件尾的一位
    bytes[bytes.length - 10] ^= 0x01
    await writeFile(path, bytes)
    const got = await w.read({ ...series, start: 0n, end: ns(day(5)) })
    expect(got).toEqual(makeBars('ohlcv-1m', ID, day(0), 240, 1))
    expect(await w.isCovered(series, ns(day(0)), ns(day(1)))).toBe(true)
    expect(await w.isCovered(series, ns(day(1)), ns(day(2)))).toBe(false)
    await putDay(w, 1) // 回补
    expect(await w.read({ ...series, start: 0n, end: ns(day(5)) })).toHaveLength(480)
  })

  it('整文件写被杀：目标路径上没有半截文件，tmp/ 下的残留启动时清掉', async () => {
    const w = await openAt()
    await putDay(w, 0)
    await w.close()
    open = []
    await writeFile(join(dir(), 'tmp', 'dead.tmp'), 'half')
    const again = await openAt()
    expect(await readdir(join(dir(), 'tmp')).catch(() => [])).toEqual([])
    expect(await again.read({ ...series, start: 0n, end: ns(day(5)) })).toHaveLength(240)
  })
})

describe('显式只读打开（体检命令，决策记录 0046）', () => {
  const series = { schema: 'ohlcv-1m' as const, instrument: ID }
  /** 目录下每个文件与目录的相对路径、大小、修改时间（纳秒），用来证明一个字节也没动。 */
  async function snapshot(root: string): Promise<string[]> {
    const out: string[] = []
    const walk = async (path: string, rel: string) => {
      for (const entry of await readdir(path, { withFileTypes: true }).catch(() => [])) {
        const child = join(path, entry.name)
        const info = await stat(child, { bigint: true })
        out.push(`${rel}/${entry.name}:${entry.isDirectory() ? 'dir' : info.size}:${info.mtimeNs}`)
        if (entry.isDirectory()) await walk(child, `${rel}/${entry.name}`)
      }
    }
    await walk(root, '')
    return out.sort()
  }

  it('目录不存在：当空仓库读，不建任何东西', async () => {
    const w = await openWarehouse({ dir: dir(), readOnly: true })
    open.push(w)
    expect(w.readOnly).toBe(true)
    expect(await w.list()).toEqual([])
    expect(await w.read({ ...series, start: 0n, end: ns(T0) })).toEqual([])
    expect(await readdir(root)).toEqual([])
  })

  it('读得到写入方存的数据，目录里没有锁、没有多出的文件，服务占着写锁时照读', async () => {
    const writer = await openAt()
    const bars = makeBars('ohlcv-1m', ID, T0, 240)
    await writer.put({ ...series, source: 'test', records: bars, from: ns(T0), to: ns(T0 + DAY_MS) })
    // tmp/ 里留一个别人（写入方）的临时文件：只读打开不许清它
    await mkdir(join(dir(), 'tmp'), { recursive: true })
    await writeFile(join(dir(), 'tmp', 'other.tmp'), 'half')
    const before = await snapshot(dir())
    const reader = await openWarehouse({ dir: dir(), readOnly: true })
    open.push(reader)
    expect(reader.readOnly).toBe(true)
    expect(await reader.read({ ...series, start: ns(T0), end: ns(T0 + DAY_MS) })).toEqual(bars)
    expect(await reader.isCovered(series, ns(T0), ns(T0 + DAY_MS))).toBe(true)
    expect(await reader.list()).toEqual([{ ...series, source: 'test' }])
    expect(await snapshot(dir())).toEqual(before)
  })

  it('读到坏帧也不重写文件（可写的那份会丢帧重写）', async () => {
    const writer = await openAt()
    await writer.put({
      ...series,
      source: 'test',
      records: makeBars('ohlcv-1m', ID, T0, 240),
      from: ns(T0),
      to: ns(T0 + DAY_MS),
    })
    await writer.close()
    open = []
    const path = filePath(dir(), 'ohlcv-1m', ID, '2026')
    const bytes = await readFile(path)
    bytes[bytes.length - 20] ^= 0xff // 数据帧里翻一个字节：校验对不上
    await writeFile(path, bytes)
    const before = await snapshot(dir())
    const reader = await openWarehouse({ dir: dir(), readOnly: true })
    open.push(reader)
    expect(await reader.read({ ...series, start: 0n, end: ns(T0 + DAY_MS) })).toEqual([])
    expect(await snapshot(dir())).toEqual(before)
    expect(await readFile(path)).toEqual(bytes)
  })

  it('布局版本不认识：照样拒绝', async () => {
    const w = await openAt()
    await w.close()
    open = []
    await writeFile(join(dir(), 'VERSION'), '99\n')
    await expect(openWarehouse({ dir: dir(), readOnly: true })).rejects.toBeInstanceOf(WarehouseVersionError)
  })
})

describe('写入锁与版本', () => {
  it('第二个打开的是只读：读得到，写什么也不做', async () => {
    const w = await openAt()
    await w.put({
      schema: 'ohlcv-1d',
      instrument: ID,
      source: 'test',
      records: makeBars('ohlcv-1d', ID, T0, 3),
      from: ns(T0),
      to: ns(T0 + 3 * DAY_MS),
    })
    const second = await openAt()
    expect(w.readOnly).toBe(false)
    expect(second.readOnly).toBe(true)
    expect(await second.read({ schema: 'ohlcv-1d', instrument: ID, start: 0n, end: ns(T0 + 9 * DAY_MS) })).toHaveLength(
      3,
    )
    const path = filePath(dir(), 'ohlcv-1d', ID, 'all')
    const before = await digest(path)
    expect(
      (
        await second.put({
          schema: 'ohlcv-1d',
          instrument: ID,
          source: 'x',
          records: [],
          from: ns(T0 + 9 * DAY_MS),
          to: ns(T0 + 10 * DAY_MS),
        })
      ).written,
    ).toBe(false)
    expect(await digest(path)).toBe(before)
  })

  it('第一个关掉以后锁放开，新打开的能写；关掉的那个不再写', async () => {
    const w = await openAt()
    await w.close()
    expect(w.readOnly).toBe(true)
    const late = { schema: 'ohlcv-1d', instrument: ID, source: 'x', records: [], from: ns(T0), to: ns(T0 + 1) } as const
    expect((await w.put(late)).written).toBe(false)
    open = []
    const next = await openAt()
    expect(next.readOnly).toBe(false)
  })

  it('布局版本不认识：拒绝打开', async () => {
    const w = await openAt()
    await w.close()
    open = []
    await writeFile(join(dir(), 'VERSION'), '99\n')
    await expect(openWarehouse({ dir: dir() })).rejects.toBeInstanceOf(WarehouseVersionError)
  })

  it('刚建的仓库 firstStart 为真，再打开为假', async () => {
    const w = await openAt()
    expect(w.firstStart).toBe(true)
    await w.close()
    open = []
    expect((await openAt()).firstStart).toBe(false)
    expect((await stat(join(dir(), 'VERSION'))).size).toBeGreaterThan(0)
  })
})
