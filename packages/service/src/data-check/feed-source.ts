// SPDX-License-Identifier: AGPL-3.0-only
import { NotRepresentableError, barToOhlcv, intervalOfOhlcvSchema } from '@katanaview/market/bars-standard'
import { createInstrumentMaster } from '@katanaview/market/instrument-master'
import {
  DataSourceError,
  declares,
  type CapabilityDeclaration,
  type DataSource,
} from '@katanaview/market/wire/standard/source'
import { isKnownVenue, parseInstrumentId } from '@katanaview/market/wire/standard/venue'
import { type Directory, type ServedFeed } from '@katanaview/market/wire/source'
import { type OhlcvSchemaName, type RecordOf, type SchemaName } from '@katanaview/market/wire/standard/records'
import { fetchFeedBars } from '../warehouse/bars-store.ts'

// 现有连接器（OKX、币安、A 股公开数据）到标准 DataSource 的只读转换层，只给体检用（决策记录 0046）。
// 连接器本身没有迁到新接口（0044 的「这一票没做」），体检不改它们，在这里把它们的输出换成标准记录：
// - ohlcv-*：连接器的 getBars（毫秒、浮点）经 bars-standard.ts 的 barToOhlcv 换成标准 K 线，取法同仓库回补（warehouse/bars-store.ts 的 createFeedBackfillSource）；
// - definition：品种目录（Instrument）换成标准的品种定义。目录取不到时不声明 definition，体检按默认最小价位核对并在报告里提示。
// 取不到数据（上游错误）报 DataSourceError('unavailable')，不回空数组冒充（决策记录 0005）；换不成标准记录的 K 线（NotRepresentableError）原样抛出，体检据此记「未核对」。

const MAX_NS = (1n << 64n) - 2n

export type FeedSourceOptions = {
  /** 数据源编号（binance、okx、ashare）：回补的取数函数按它找 feed，也写进来源标记。 */
  id: string
  feed: ServedFeed
  /** 能力声明里的场所（场所代码）：体检从样本里知道这个源要问哪些场所。 */
  venues: readonly string[]
  /** 品种目录；不给或取不到就没有 definition。 */
  directory?: Directory
  /** 目录取不到的原因（给报告提示）。 */
  directoryError?: string
}

export type FeedSource = DataSource & {
  /** 报告用：没有品种定义时的原因。 */
  readonly directoryError: string | undefined
  /** 取走并清掉这个序列因取整记下的提示。 */
  takeNotes(instrument: string, schema: OhlcvSchemaName): string[]
}

const OHLCV: readonly OhlcvSchemaName[] = ['ohlcv-1s', 'ohlcv-1m', 'ohlcv-1h', 'ohlcv-1d']

export function createFeedSource(options: FeedSourceOptions): FeedSource {
  const { id, feed, directory } = options
  // 品种主表：这个源的目录灌进去，definition 请求从主表取（决策记录 0047）；体检不关心代码映射，原代码就用品种 id 的代码部分。
  const master = createInstrumentMaster()
  if (directory)
    master.load(
      id,
      directory.instruments.map((instrument) => ({ instrument, sourceCode: instrument.ref })),
      new Date().toISOString().slice(0, 10),
    )
  const venueOf = (instrument: string) => parseInstrumentId(instrument)?.venue
  const rounded = new Map<string, Map<string, number>>()
  const signal = new AbortController().signal

  const capabilities = (): readonly CapabilityDeclaration[] => {
    const all = [...options.venues]
    return [
      ...OHLCV.map((schema): CapabilityDeclaration => ({ schema, mode: 'history', venues: all })),
      ...(directory ? [{ schema: 'definition', mode: 'history', venues: all } satisfies CapabilityDeclaration] : []),
    ]
  }

  const source: FeedSource = {
    id,
    directoryError: options.directoryError,
    takeNotes(instrument, schema) {
      const key = `${instrument}\0${schema}`
      const fields = rounded.get(key)
      rounded.delete(key)
      if (!fields) return []
      return [
        `${[...fields].map(([field, count]) => `${field} ${count} 根`).join('、')} 的数值比标准精度 1e-9 还细，按 1e-9 取整（四舍六入五成双）后核对`,
      ]
    },
    capabilities,
    async request(request) {
      const { schema, instrument, start, end } = request
      const venue = venueOf(instrument)
      if (!venue || !isKnownVenue(venue)) throw new DataSourceError('unknown_instrument', `不认识的品种 ${instrument}`)
      if (!declares(source, schema, 'history', instrument))
        throw new DataSourceError('unsupported', `${id} 没有 ${schema} 的历史`)
      if (end <= start) throw new DataSourceError('bad_request', '终点不晚于起点')
      if (directory && !master.definition(instrument))
        throw new DataSourceError('unknown_instrument', `${id} 的品种目录里没有 ${instrument}`)
      if (schema === 'definition') {
        // 目录给的定义没有时间维度：只有一版，生效时间是灌进主表的那天；按 [start, end) 的约定取。
        const found = master.definition(instrument)!
        return (found.hd.ts_event >= start && found.hd.ts_event < end ? [found] : []) as never
      }
      const key = `${instrument}\0${schema}`
      let records: readonly RecordOf<SchemaName>[]
      try {
        const bars = await fetchFeedBars(
          feed,
          instrument,
          intervalOfOhlcvSchema(schema as OhlcvSchemaName),
          start,
          end > MAX_NS ? MAX_NS : end,
          signal,
        )
        // 审计会把同一段问好几遍（可重复、切半、limit）：一次请求里每个字段取整了几根，跨请求取最大的，不累加。
        const counts = new Map<string, number>()
        records = bars.map((bar) =>
          barToOhlcv(schema as OhlcvSchemaName, instrument, bar, {
            onRounded: (field) => counts.set(field, (counts.get(field) ?? 0) + 1),
          }),
        )
        if (counts.size > 0) {
          const fields = rounded.get(key) ?? new Map<string, number>()
          for (const [field, count] of counts) fields.set(field, Math.max(fields.get(field) ?? 0, count))
          rounded.set(key, fields)
        }
      } catch (error) {
        if (error instanceof NotRepresentableError) throw error
        throw new DataSourceError('unavailable', error instanceof Error ? error.message : String(error))
      }
      const limited = request.limit === undefined ? records : records.slice(0, request.limit)
      return limited as never
    },
  }
  return source
}
