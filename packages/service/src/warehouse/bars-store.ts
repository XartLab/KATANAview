// SPDX-License-Identifier: AGPL-3.0-only
import {
  NotRepresentableError,
  barToOhlcv,
  intervalOfOhlcvSchema,
  ohlcvSchemaOfInterval,
} from '@katanaview/market/bars-standard'
import { type HistoryChunkId, type HistoryStore } from '@katanaview/market/history-cache'
import { type Bar } from '@katanaview/market/datafeed'
import { isKnownVenue, parseInstrumentId } from '@katanaview/market/wire/standard/venue'
import { msToNs } from '@katanaview/market/wire/standard/fixed'
import { type OhlcvSchemaName, type RecordOf } from '@katanaview/market/wire/standard/records'
import { type ServedFeed } from '@katanaview/market/wire/source'
import type { BackfillSource } from './backfill.ts'
import { BUY_ABSENT, type OhlcvColumns } from './dbn.ts'
import { classifyEmpty } from './calendar.ts'
import type { Warehouse } from './warehouse.ts'

// 仓库接进服务（#1623，决策记录 0045）：packages/market 的历史块缓存（withHistoryCache）只认 HistoryStore 的 read / write 一块，
// 这里让 K 线的块读写落到仓库里，上层的缓存逻辑（只存已过完的段、同一块合成一个在途请求、先读存储再问数据源）原样不动。
// 旧的磁盘块缓存已经去掉（仓库是唯一的本地存储）：仓库装不下的块不存，下次再问数据源，是缓存没命中、不是错误：
// - 逐笔（下一票接进仓库）；
// - 不是标准四个周期的 K 线（M5、H4 之类）；
// - 成交量为负、开盘时间没对齐周期、买入量超出 [0, 成交量] 的（OKX 按北京时间开的日线）：见 bars-standard.ts 的 NotRepresentableError。
// 币安 K 线的主动买入量存在仓库里（标准 ohlcv 的扩展字段 x_buy_volume，0044）。
// 「装不下」是逐块判断的：转换抛 NotRepresentableError 就这一块不存，别的块照进仓库。
// 没过完的最新一块走 refresh：读仓库已有的，只向数据源要缺的那一段（Warehouse.update，从最后一个闭合覆盖接着取、替换最后一根暂定的），
// 再把整块读出来（决策记录 0045 第 6 条的增量语义）。

const PAGE = 4000

const isStandardBars = (id: HistoryChunkId) => id.dataset === 'bars' && ohlcvSchemaOfInterval(id.interval) !== undefined

/** 一列 u64（按落盘缩放）取第 i 行的数：高 32 位小于 2^21 时整个数小于 2^53，直接按双精度算；更大的才退回 bigint。 */
function scaledU64(column: BigUint64Array, words: Uint32Array, i: number, decimals: number): number {
  const high = words[2 * i + 1]
  return high < 2 ** 21
    ? ((high * 4294967296 + words[2 * i]) * 10 ** (9 - decimals)) / 1e9
    : Number(column[i] * 10n ** BigInt(9 - decimals)) / 1e9
}

/**
 * 列换成 K 线（图表的 Datafeed 要的对象数组，这一步按定义就得造对象）。数值不经过 bigint：64 位整数按高低 32 位拼成双精度，
 * 与 fromFixed（Number(bigint) / 1e9）逐位一致（单次舍入，同一个结果）；成交量与买入量先乘回落盘时的缩放（10 的 9 − 位数 次方，双精度里精确），
 * 超过 2^53 的 u64 才退回 bigint。时间取毫秒：K 线的开盘时间至少是整秒，所以四舍五入到毫秒是精确的。
 */
export function columnsToBars(columns: OhlcvColumns): Bar[] {
  const ts = new Uint32Array(columns.ts.buffer, columns.ts.byteOffset, columns.rows * 2)
  const price = (column: BigInt64Array) => {
    const words = new Uint32Array(column.buffer, column.byteOffset, columns.rows * 2)
    const signed = new Int32Array(column.buffer, column.byteOffset, columns.rows * 2)
    return (i: number) => (signed[2 * i + 1] * 4294967296 + words[2 * i]) / 1e9
  }
  const open = price(columns.open)
  const high = price(columns.high)
  const low = price(columns.low)
  const close = price(columns.close)
  const volumeWords = new Uint32Array(columns.volume.buffer, columns.volume.byteOffset, columns.rows * 2)
  const buy = columns.buy
  const buyWords = buy && new Uint32Array(buy.buffer, buy.byteOffset, columns.rows * 2)
  const bars: Bar[] = new Array(columns.rows)
  for (let i = 0; i < columns.rows; i++) {
    const bar: Bar = {
      time: Math.round((ts[2 * i + 1] * 4294967296 + ts[2 * i]) / 1e6),
      open: open(i),
      high: high(i),
      low: low(i),
      close: close(i),
      volume: scaledU64(columns.volume, volumeWords, i, columns.qtyDecimals[i]),
    }
    if (buy && buyWords && buy[i] !== BUY_ABSENT) bar.buyVolume = scaledU64(buy, buyWords, i, columns.qtyDecimals[i])
    bars[i] = bar
  }
  return bars
}

export type WarehouseBarStoreOptions = {
  warehouse: Warehouse
  log?: (message: string, error?: unknown) => void
}

/** 历史块缓存的存储：K 线落仓库，装不下的不存。 */
export function createWarehouseBarStore(options: WarehouseBarStoreOptions): HistoryStore {
  const { warehouse, log } = options
  const seriesOf = (id: HistoryChunkId) => {
    const schema = isStandardBars(id) ? ohlcvSchemaOfInterval(id.interval) : undefined
    // 品种 id 就是图表请求里的 symbol（「代码.场所」，场所已登记）；别的写法仓库不存。
    const parsed = schema ? parseInstrumentId(id.symbol) : null
    return schema && parsed && isKnownVenue(parsed.venue) ? { schema, instrument: id.symbol } : undefined
  }
  // 装不下的序列（数据源给的 K 线换不成标准记录）：记住，不再为它走 refresh（否则每次请求最新一块都白取一遍再换不成）。
  const unrepresentable = new Set<string>()
  // 同一块的 refresh 合成一个在途的（几个图表同时要最新一块）。
  const refreshing = new Map<string, Promise<readonly Bar[] | null>>()

  // 缓存读不到一块时（随后向数据源取整块、再 write），记下这一刻的清除代次：取数期间这个序列被清除了（#2860），取回来的不写回去
  const generations = new Map<string, number>()
  const chunkKey = (id: HistoryChunkId) => `${id.source}|${id.symbol}|${id.interval}|${id.start}`
  return {
    async read(id) {
      const series = seriesOf(id)
      if (!series) return null
      const from = msToNs(id.start)
      const to = msToNs(id.end)
      generations.set(chunkKey(id), warehouse.generation(series))
      // 整块都取过才算有（取过但没数据的天是 0 行的覆盖帧，读出来是空数组，不是 null）
      if (!(await warehouse.isCovered(series, from, to))) return null
      const columns = await warehouse.readColumns({ ...series, start: from, end: to })
      // 读的时候发现坏帧会被丢掉、覆盖随之变成缺口：这时手里的列缺了一段，不能当整块交出去（上层会把它记进热缓存），回 null 让上层重取
      return (await warehouse.isCovered(series, from, to)) ? columnsToBars(columns) : null
    },
    async write(id, rows) {
      const series = seriesOf(id)
      const generation = generations.get(chunkKey(id))
      generations.delete(chunkKey(id))
      if (!series || warehouse.readOnly) return
      let records: RecordOf<OhlcvSchemaName>[]
      try {
        records = (rows as readonly Bar[]).map((bar) => barToOhlcv(series.schema, series.instrument, bar))
      } catch (error) {
        if (!(error instanceof NotRepresentableError)) throw error
        log?.(`这一块装不进仓库，不存（${error.message}）：${id.symbol} ${id.interval}`)
        return
      }
      // 0 行：交易日历上本来没有交易的段才记成覆盖；该有数据却回了空的不记，缺口检测下次仍报它（见 gaps.ts 的 classifyEmpty）
      if (records.length === 0) {
        const reason = classifyEmpty(series.instrument, msToNs(id.start), msToNs(id.end))
        if (reason === 'source-returned-empty') {
          log?.(`源回了 0 行，不记覆盖（${reason}）：${id.symbol} ${id.interval}`)
          await warehouse.recordFetch(
            series,
            { source: id.source, result: reason, from: msToNs(id.start), to: msToNs(id.end) },
            generation,
          )
          return
        }
      }
      await warehouse.put({
        ...series,
        source: id.source,
        records,
        from: msToNs(id.start),
        to: msToNs(id.end),
        generation,
      })
      await warehouse.recordFetch(
        series,
        {
          source: id.source,
          result: records.length === 0 ? 'confirmed-no-data' : 'rows',
          from: msToNs(id.start),
          to: msToNs(id.end),
          ...(records.length === 0 ? {} : { rows: records.length }),
        },
        generation,
      )
    },
    async refresh(id, fetch) {
      const series = seriesOf(id)
      if (!series || warehouse.readOnly) return null
      const key = `${id.source}\0${id.symbol}\0${id.interval}\0${id.start}`
      if (unrepresentable.has(`${id.source}\0${id.symbol}\0${id.interval}`)) return null
      const running = refreshing.get(key)
      if (running) return running
      const run = (async () => {
        try {
          const from = msToNs(id.start)
          const result = await warehouse.update({
            ...series,
            source: id.source,
            start: from,
            floor: from,
            fetch: async (low, high) =>
              (await fetch(Number(low / 1_000_000n), Number((high + 999_999n) / 1_000_000n))).map((bar) =>
                barToOhlcv(series.schema, series.instrument, bar),
              ),
          })
          const to = msToNs(id.end)
          const closedTo = result.settled < to ? result.settled : to
          // 这一块闭合的部分有洞（更早有一段没取过）：交给上层直接问数据源，洞由回补去补
          if (!(await warehouse.isCovered(series, from, closedTo))) return null
          const columns = await warehouse.readColumns({ ...series, start: from, end: to })
          // 同 read：读的时候丢了坏帧，手里的列缺了一段就不能交出去
          return (await warehouse.isCovered(series, from, closedTo)) ? columnsToBars(columns) : null
        } catch (error) {
          if (!(error instanceof NotRepresentableError)) throw error
          unrepresentable.add(`${id.source}\0${id.symbol}\0${id.interval}`)
          log?.(`这个序列的 K 线装不进仓库，不再走仓库的增量更新（${error.message}）：${id.symbol} ${id.interval}`)
          return null
        } finally {
          refreshing.delete(key)
        }
      })()
      refreshing.set(key, run)
      return run
    },
  }
}

/**
 * 取 [from, to) 的 K 线：从新往旧翻页（同历史块缓存的整块取法：一页不满就是取全了；单页 4000 小于两个交易所的单次上限），
 * 按时间去重、升序。回补与体检（data-check）共用。
 */
export async function fetchFeedBars(
  feed: ServedFeed,
  symbol: string,
  interval: string,
  from: bigint,
  to: bigint,
  signal: AbortSignal,
): Promise<Bar[]> {
  const start = Number(from / 1_000_000n)
  const byTime = new Map<number, Bar>()
  let cursor = Number(to / 1_000_000n) - 1
  for (;;) {
    const page = await feed.getBars({ symbol, interval, start, end: cursor, limit: PAGE, signal })
    signal.throwIfAborted()
    let oldest = Infinity
    for (const bar of page) {
      if (bar.time < start || bar.time > cursor) continue
      byTime.set(bar.time, bar)
      oldest = Math.min(oldest, bar.time)
    }
    if (page.length < PAGE || oldest <= start || !Number.isFinite(oldest)) break
    cursor = oldest - 1
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time)
}

/**
 * 回补的数据来源：用已登记的连接器取现有的 K 线，换成标准记录。连接器没登记、换不成标准记录都抛错，由回补记原因并跳过。
 */
export function createFeedBackfillSource(
  feeds: ReadonlyMap<string, ServedFeed>,
  sourceId: string,
): BackfillSource | undefined {
  const feed = feeds.get(sourceId)
  if (!feed) return undefined
  return {
    id: sourceId,
    async fetch(series, from, to, signal) {
      const interval = intervalOfOhlcvSchema(series.schema as Parameters<typeof intervalOfOhlcvSchema>[0])
      const schema = ohlcvSchemaOfInterval(interval)!
      return (await fetchFeedBars(feed, series.instrument, interval, from, to, signal)).map((bar) =>
        barToOhlcv(schema, series.instrument, bar),
      )
    },
  }
}
