// SPDX-License-Identifier: AGPL-3.0-only
import {
  NotRepresentableError,
  barToOhlcv,
  instrumentIdOfRef,
  intervalOfOhlcvSchema,
  refOfInstrumentId,
  type ConvertOptions,
  type Instrument,
} from '@katanaview/market'
import {
  DataSourceError,
  RTYPE,
  UNDEF_PRICE,
  UNDEF_TIMESTAMP,
  declares,
  parseInstrumentId,
  toFixed,
  type CapabilityDeclaration,
  type DataSource,
  type Directory,
  type OhlcvSchemaName,
  type RecordOf,
  type SchemaName,
  type ServedFeed,
} from '@katanaview/market/wire'
import { fetchFeedBars } from '../warehouse/bars-store.ts'

// 现有连接器（OKX、币安、A 股公开数据）到标准 DataSource 的只读转换层，只给体检用（决策记录 0046）。
// 连接器本身没有迁到新接口（0044 的「这一票没做」），体检不改它们，在这里把它们的输出换成标准记录：
// - ohlcv-*：连接器的 getBars（毫秒、浮点）经 bars-standard.ts 的 barToOhlcv 换成标准 K 线，取法同仓库回补（warehouse/bars-store.ts 的 createFeedBackfillSource）；
// - definition：品种目录（Instrument）换成标准的品种定义。目录取不到时不声明 definition，体检按默认最小价位核对并在报告里提示。
// 取不到数据（上游错误）报 DataSourceError('unavailable')，不回空数组冒充（决策记录 0005）；换不成标准记录的 K 线（NotRepresentableError）原样抛出，体检据此记「未核对」。

const MAX_NS = (1n << 64n) - 2n

/** 目录里的品种换成标准定义（同 market/sim/standard.ts 的 definitionOf，那份在模拟市场里，服务的正式依赖图不引它）。 */
export function definitionOf(instrument: Instrument, id: string): RecordOf<'definition'> {
  const class_ =
    instrument.venue === 'sse' || instrument.venue === 'szse' || instrument.venue === 'bse'
      ? 'K'
      : instrument.product === 'perp'
        ? 'F'
        : 'X'
  return {
    hd: { rtype: RTYPE.definition, ts_event: 0n, instrument: id },
    ts_recv: 0n,
    min_price_increment: toFixed(instrument.tickSize),
    expiration: UNDEF_TIMESTAMP,
    activation: UNDEF_TIMESTAMP,
    high_limit_price: UNDEF_PRICE,
    low_limit_price: UNDEF_PRICE,
    ...(instrument.contractMultiplier === undefined ? {} : { contract_multiplier: instrument.contractMultiplier }),
    ...(instrument.minQty === undefined ? {} : { min_trade_vol: toFixed(instrument.minQty) }),
    currency: instrument.quote,
    raw_symbol: id.slice(0, id.lastIndexOf('.')),
    exchange: id.slice(id.lastIndexOf('.') + 1),
    asset: instrument.base,
    instrument_class: class_,
    security_update_action: 'A',
    x_asset_class: instrument.category as RecordOf<'definition'>['x_asset_class'],
    x_product: instrument.product as RecordOf<'definition'>['x_product'],
    x_price_precision: instrument.precision,
    ...(instrument.qtyStep === undefined ? {} : { x_qty_increment: toFixed(instrument.qtyStep) }),
    ...(instrument.name === undefined ? {} : { x_name: instrument.name }),
    ...(instrument.board === undefined ? {} : { x_board: instrument.board }),
    ...(instrument.flags?.length ? { x_flags: [...instrument.flags] } : {}),
    ...(instrument.kind === undefined ? {} : { x_kind: instrument.kind }),
    ...(instrument.listedOn === undefined ? {} : { x_listed_on: instrument.listedOn }),
    ...(instrument.delaySeconds === undefined ? {} : { x_delay_seconds: instrument.delaySeconds }),
  }
}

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
  /**
   * exact（默认）：换不成无损的标准记录就抛 NotRepresentableError，同仓库（仓库往返用它）；
   * nearest：浮点噪声与超大数按 1e-9 四舍五入收下，取整过的字段记在 takeNotes 里（契约检查用它：核对的是数据，不是仓库能不能无损地存）。
   */
  precision?: ConvertOptions['precision']
}

export type FeedSource = DataSource & {
  /** 报告用：没有品种定义时的原因。 */
  readonly directoryError: string | undefined
  /** 取走并清掉这个序列因取整记下的提示（nearest 模式；exact 模式没有）。 */
  takeNotes(instrument: string, schema: OhlcvSchemaName): string[]
}

const OHLCV: readonly OhlcvSchemaName[] = ['ohlcv-1s', 'ohlcv-1m', 'ohlcv-1h', 'ohlcv-1d']

export function createFeedSource(options: FeedSourceOptions): FeedSource {
  const { id, feed, directory } = options
  const byId = new Map<string, Instrument>()
  for (const instrument of directory?.instruments ?? []) {
    const standard = instrumentIdOfRef(instrument.ref)
    if (standard) byId.set(standard, instrument)
  }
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
        `${[...fields].map(([field, count]) => `${field} ${count} 根`).join('、')} 的数值比 1e-9 还细或大到双精度装不下，按 1e-9 四舍五入后核对；` +
          '仓库现在存不下这样的 K 线（bars-standard.ts 要求无损，所以「仓库往返」那一项是未核对）',
      ]
    },
    capabilities,
    async request(request) {
      const { schema, instrument, start, end } = request
      const venue = venueOf(instrument)
      if (!venue || !refOfInstrumentId(instrument))
        throw new DataSourceError('unknown_instrument', `不认识的品种 ${instrument}`)
      if (!declares(source, schema, 'history', instrument))
        throw new DataSourceError('unsupported', `${id} 没有 ${schema} 的历史`)
      if (end <= start) throw new DataSourceError('bad_request', '终点不晚于起点')
      if (directory && !byId.has(instrument))
        throw new DataSourceError('unknown_instrument', `${id} 的品种目录里没有 ${instrument}`)
      if (schema === 'definition') {
        // 定义没有时间维度：只有一版，生效时间记 0（未知），按 [start, end) 的约定取。
        const found = definitionOf(byId.get(instrument)!, instrument)
        return (found.hd.ts_event >= start && found.hd.ts_event < end ? [found] : []) as never
      }
      const symbol = refOfInstrumentId(instrument)!
      const key = `${instrument}\0${schema}`
      let records: readonly RecordOf<SchemaName>[]
      try {
        const bars = await fetchFeedBars(
          feed,
          symbol,
          intervalOfOhlcvSchema(schema as OhlcvSchemaName),
          start,
          end > MAX_NS ? MAX_NS : end,
          signal,
        )
        // 审计会把同一段问好几遍（可重复、切半、limit）：一次请求里每个字段取整了几根，跨请求取最大的，不累加。
        const counts = new Map<string, number>()
        records = bars.map((bar) =>
          barToOhlcv(
            schema as OhlcvSchemaName,
            instrument,
            bar,
            options.precision === 'nearest'
              ? { precision: 'nearest', onRounded: (field) => counts.set(field, (counts.get(field) ?? 0) + 1) }
              : {},
          ),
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
