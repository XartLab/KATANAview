// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源 v2（#2258）：0044 的 DataSource（记录）→ 服务里一个数据源对象（ServedSource）要的 K 线与品种目录。
// 现有连接器（OKX、币安、A 股）还没迁到 0044 的接口（决策记录 0044 的「这一票没做」），图表与前端按旧的 Datafeed 取数，
// 所以用户的源在这里换一次：ohlcv-* 记录 ↔ Bar（bars-standard.ts 的 ohlcvToBar，同本地仓库用的那套转换）。
// 取数语义照 Datafeed.getBars：升序，开盘时间在 [start, end] 里最近的最多 limit 根。窗口按 limit 个周期往回算，
// 所以没成交的时段没有柱（0044）时返回的会少于 limit 根；图表要更早的就带更早的 end 再问。
// 只有 K 线进图表；逐笔、盘口、定义、统计这些 schema 现在只进准入与数据检查，不进 Datafeed（#2258 的 PR 里写了）。

import { intervalOfOhlcvSchema, ohlcvSchemaOfInterval, ohlcvToBar } from '@katanaview/market/bars-standard'
import { type Instrument } from '@katanaview/market/instruments'
import { OHLCV_INTERVAL_NS, type OhlcvSchemaName, type RecordOf } from '@katanaview/market/wire/standard/records'
import { msToNs } from '@katanaview/market/wire/standard/fixed'
import { type Bar, type BarsRequest } from '@katanaview/market/wire/datafeed'
import { type DataSource } from '@katanaview/market/wire/standard/source'
import { type Directory, type ServedFeed } from '@katanaview/market/wire/source'
import type { CustomInstrument, CustomSourceConfig } from './config.ts'

const NS_PER_MS = 1_000_000n

/** 配置里一个品种 → 品种目录的一项；价格显示几位小数没写就取最小价位的小数位数。 */
export function instrumentOf(entry: CustomInstrument, venue: string): Instrument {
  const decimals = (String(entry.tick).split('.')[1] ?? '').length
  const perp = entry.product === 'perp'
  return {
    ref: `${entry.code}.${venue}`,
    // 显示用的代码：永续去掉 -PERP 加 .P（决策记录 0044 第 3 条）
    code: perp ? `${entry.code.replace(/-PERP$/, '')}.P` : entry.code,
    symbol: entry.code,
    venue,
    category: entry.category,
    product: entry.product,
    base: entry.base,
    quote: entry.quote,
    precision: entry.precision ?? decimals,
    tickSize: entry.tick,
    ...(entry.name ? { name: entry.name } : {}),
  }
}

export const directoryOf = (config: CustomSourceConfig): Directory => ({
  instruments: config.instruments.map((entry) => instrumentOf(entry, config.venue!)),
  quotes: new Map(),
})

/** 声明了历史的 ohlcv schema 对应的图表周期。 */
export const nativeIntervals = (schemas: readonly string[]): string[] =>
  schemas.filter((schema): schema is OhlcvSchemaName => schema in OHLCV_INTERVAL_NS).map(intervalOfOhlcvSchema)

export type BarsFeedOptions = {
  source: DataSource
  /** 现在（毫秒）：没给 end 的请求取到现在为止。 */
  now: () => number
  /**
   * 这个周期向上游一次最多取多少根（单页的源：上限减去闭区间多给的两根，sources.ts）；没有限制是 undefined。
   * 图表一次要的比它多时，窗口切成几段各取一次再接起来，结果与一次取完一样；不切的话上游给满一页就报 truncated，
   * 图表往左翻历史（一页 1000 根）总会撞上。
   */
  maxBarsPerRequest?: (schema: OhlcvSchemaName) => number | undefined
}

/** 没有声明实时（poll）的周期：不推，状态报没有实时（不假装在推）。 */
const noLive = (onStatus: Parameters<ServedFeed['subscribeBars']>[2]) =>
  onStatus?.(false, /*i18n*/ { id: 'service.custom.noLive', message: '这个自定义数据源只有历史 K 线，没有实时更新' })

export function createBarsFeed(options: BarsFeedOptions): Pick<ServedFeed, 'getBars' | 'subscribeBars'> {
  const { source } = options
  return {
    subscribeBars(request, onBar, onStatus) {
      const schema = ohlcvSchemaOfInterval(request.interval)
      if (!schema) throw new Error(`no ${request.interval} bars`)
      if (request.adjust && request.adjust !== 'none') throw new Error('this source has no adjusted bars')
      const live = source
        .capabilities()
        .some((capability) => capability.schema === schema && capability.mode === 'live')
      if (!live || !source.subscribe) {
        noLive(onStatus)
        return () => {}
      }
      // 实时 K 线：0044 允许同一个 ts_event 重复推，后到的替换先前的，图表的 onBar 也是同一个语义。
      return source.subscribe(
        { schema, instrument: request.symbol },
        (records) => {
          for (const record of records as RecordOf<OhlcvSchemaName>[]) onBar(ohlcvToBar(record))
        },
        onStatus,
      )
    },
    async getBars(request: BarsRequest): Promise<Bar[]> {
      const schema = ohlcvSchemaOfInterval(request.interval)
      if (!schema) throw new Error(`no ${request.interval} bars`)
      if (request.adjust && request.adjust !== 'none') throw new Error('this source has no adjusted bars')
      const endMs = request.end ?? options.now()
      const end = msToNs(endMs) + NS_PER_MS
      const span = OHLCV_INTERVAL_NS[schema] * BigInt(request.limit)
      const earliest = end > span ? end - span : 0n
      const requested = request.start === undefined ? 0n : msToNs(request.start)
      const start = requested > earliest ? requested : earliest
      if (end <= start) return []
      const step = options.maxBarsPerRequest?.(schema)
      const stride = step === undefined ? undefined : OHLCV_INTERVAL_NS[schema] * BigInt(Math.max(1, step))
      // 从右往左一段一段取（最新的先取），已经够 limit 根就不再往左。
      let records: RecordOf<OhlcvSchemaName>[] = []
      for (let to = end; to > start && records.length < request.limit;) {
        const from = stride !== undefined && to - stride > start ? to - stride : start
        const part = (await source.request!({
          schema,
          instrument: request.symbol,
          start: from,
          end: to,
          signal: request.signal,
        })) as RecordOf<OhlcvSchemaName>[]
        records = [...part, ...records]
        to = from
      }
      return records.slice(-request.limit).map(ohlcvToBar)
    },
  }
}
