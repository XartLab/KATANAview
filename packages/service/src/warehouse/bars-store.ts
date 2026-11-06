// SPDX-License-Identifier: AGPL-3.0-only
import {
  NotRepresentableError,
  barToOhlcv,
  instrumentIdOfRef,
  intervalOfOhlcvSchema,
  ohlcvSchemaOfInterval,
  refOfInstrumentId,
  type HistoryChunkId,
  type Bar,
  type HistoryStore,
} from '@katanaview/market'
import { msToNs, type OhlcvSchemaName, type RecordOf, type ServedFeed } from '@katanaview/market/wire'
import type { BackfillSource } from './backfill.ts'
import type { OhlcvColumns } from './dbn.ts'
import type { Warehouse } from './warehouse.ts'

// 仓库接进服务（#1623，决策记录 0045）：packages/market 的历史块缓存（withHistoryCache）只认 HistoryStore 的 read / write 一块，
// 这里让 K 线的块读写落到仓库里，上层的缓存逻辑（只存已过完的段、同一块合成一个在途请求、先读存储再问数据源）原样不动。
// 仓库装不下的一律交给旧的磁盘缓存（legacy）：
// - 逐笔（下一票接进仓库）；
// - 不是标准四个周期的 K 线（M5、H4 之类）；
// - 带标准没有的字段的 K 线：币安的 K 线带主动买入量（buyVolume，图表的订单流要用），标准 ohlcv 没有这一项；
// - 价格比 1e-9 还细、开盘时间没对齐周期的（OKX 按北京时间开的日线）：见 bars-standard.ts 的 NotRepresentableError。
// 「装不下」是逐块判断的：转换抛 NotRepresentableError 就这一块走旧缓存，别的块照进仓库。

const PAGE = 4000

const isStandardBars = (id: HistoryChunkId) => id.dataset === 'bars' && ohlcvSchemaOfInterval(id.interval) !== undefined

/**
 * 列换成 K 线（图表的 Datafeed 要的对象数组，这一步按定义就得造对象）。数值不经过 bigint：64 位整数按高低 32 位拼成双精度，
 * 与 fromFixed（Number(bigint) / 1e9）逐位一致（单次舍入，同一个结果）；成交量先乘回落盘时的缩放（10 的 9 − 位数 次方，双精度里精确），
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
  const bars: Bar[] = new Array(columns.rows)
  for (let i = 0; i < columns.rows; i++) {
    const rawHigh = volumeWords[2 * i + 1]
    const volume =
      rawHigh < 2 ** 21 // 高 32 位小于 2^21：整个 u64 小于 2^53
        ? ((rawHigh * 4294967296 + volumeWords[2 * i]) * 10 ** (9 - columns.qtyDecimals[i])) / 1e9
        : Number(columns.volume[i] * 10n ** BigInt(9 - columns.qtyDecimals[i])) / 1e9
    bars[i] = {
      time: Math.round((ts[2 * i + 1] * 4294967296 + ts[2 * i]) / 1e6),
      open: open(i),
      high: high(i),
      low: low(i),
      close: close(i),
      volume,
    }
  }
  return bars
}

export type WarehouseBarStoreOptions = {
  warehouse: Warehouse
  /** 仓库装不下的交给它（旧的磁盘缓存）。 */
  legacy: HistoryStore
  log?: (message: string, error?: unknown) => void
}

/** 历史块缓存的存储：K 线落仓库，装不下的落旧缓存。 */
export function createWarehouseBarStore(options: WarehouseBarStoreOptions): HistoryStore {
  const { warehouse, legacy, log } = options
  return {
    async read(id) {
      const schema = isStandardBars(id) ? ohlcvSchemaOfInterval(id.interval) : undefined
      const instrument = schema ? instrumentIdOfRef(id.symbol) : undefined
      if (schema && instrument) {
        const series = { schema, instrument }
        const from = msToNs(id.start)
        const to = msToNs(id.end)
        // 整块都取过才算有（取过但没数据的天是 0 行的覆盖帧，读出来是空数组，不是 null）
        if (await warehouse.isCovered(series, from, to)) {
          const columns = await warehouse.readColumns({ ...series, start: from, end: to })
          // 读的时候发现坏帧会被丢掉、覆盖随之变成缺口：这时手里的列缺了一段，不能当整块交出去（上层会把它记进热缓存），回 null 让上层重取
          if (await warehouse.isCovered(series, from, to)) return columnsToBars(columns)
          return null
        }
      }
      return legacy.read(id)
    },
    async write(id, rows) {
      const schema = isStandardBars(id) ? ohlcvSchemaOfInterval(id.interval) : undefined
      const instrument = schema ? instrumentIdOfRef(id.symbol) : undefined
      if (!schema || !instrument || warehouse.readOnly) return legacy.write(id, rows)
      let records: RecordOf<OhlcvSchemaName>[]
      try {
        records = (rows as readonly Bar[]).map((bar) => barToOhlcv(schema, instrument, bar))
      } catch (error) {
        if (!(error instanceof NotRepresentableError)) throw error
        log?.(`这一块装不进仓库，改存旧缓存（${error.message}）：${id.symbol} ${id.interval}`)
        return legacy.write(id, rows)
      }
      await warehouse.put({
        schema,
        instrument,
        source: id.source,
        records,
        from: msToNs(id.start),
        to: msToNs(id.end),
      })
    },
  }
}

/**
 * 回补的数据来源：用已登记的连接器取现有的 K 线，换成标准记录。取 [from, to) 从新往旧翻页（同历史块缓存的整块取法：一页不满就是取全了；
 * 单页 4000 小于两个交易所的单次上限）。连接器没登记、换不成标准记录都抛错，由回补记原因并跳过。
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
      const symbol = refOfInstrumentId(series.instrument)
      if (!symbol) throw new Error(`no connector ref for ${series.instrument}`)
      const interval = intervalOfOhlcvSchema(series.schema as Parameters<typeof intervalOfOhlcvSchema>[0])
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
      const schema = ohlcvSchemaOfInterval(interval)!
      return [...byTime.values()]
        .sort((a, b) => a.time - b.time)
        .map((bar) => barToOhlcv(schema, series.instrument, bar))
    },
  }
}
