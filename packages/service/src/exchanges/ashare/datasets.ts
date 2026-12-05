// SPDX-License-Identifier: AGPL-3.0-only
// A 股公开数据提供的数据集（能力 query，#462，决策记录 0030）：这里把腾讯行情快照换成标准字段。
// 标准定义在市场包 wire/cn/market.ts。涨停四池在 pools.ts（东方财富）。
// - cn.snapshot 全市场快照：代码表来自最近的通达信盘后包（directory.ts），股票才进（ETF、指数不进），每 50 只一批问腾讯快照。
//   腾讯每批至少隔 150 毫秒，五千多只要二十来秒，所以整张表缓存：盘中 60 秒、盘后 10 分钟内再要就给缓存的；同时来的请求共用一次。
//   有一批取不到整张就失败，写原因，不拼残缺的表冒充全市场；批里回了、但漏掉的品种（腾讯对不认识的代码不给条目）照样占一行，行情各列是空（null），
//   不悄悄少行。
// - cn.indices 主要指数：一批问完；漏掉的同样占一行、各列空着。
// 时间：asOf 是这张表里最新的行情时间（腾讯的第 30 位，北京时间），availableAt 是取到的时刻。
// 名字、列名的英文源文见 wire/cn/market.ts（决策记录 0034）；取不到的原因照这个连接器别处的写法用中文。

import { CN_INDICES, CN_SNAPSHOT } from '@katanaview/market/wire/cn/market'
import { CN_SPEED } from '@katanaview/market/wire/cn/signals'
import { cnSpeedRows, pushSample, sampleOf, type MarketSample } from '@katanaview/market/cn-speed'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import type { PackageDay } from './directory.ts'
import { UpstreamError } from '../http.ts'
import { marketHours } from './periods.ts'
import { refOf, toInstrument, tencentSymbol, type AshareSymbol } from './symbols.ts'
import { QUOTE_BATCH, type Tencent, type TencentQuote } from './tencent.ts'

const BEIJING = 8 * 3_600_000
/** 全市场快照的缓存多久过期：盘中 60 秒、盘后 10 分钟（情绪分的行情输入 market-input.ts 用同一对）。 */
export const LIVE_TTL = 60_000
export const IDLE_TTL = 600_000

/** 主要指数（腾讯写法的代码段见 symbols.ts）。 */
const INDICES: readonly AshareSymbol[] = [
  { venue: 'XSHG', code: '000001' },
  { venue: 'XSHE', code: '399001' },
  { venue: 'XSHE', code: '399006' },
  { venue: 'XSHG', code: '000688' },
  { venue: 'XSHG', code: '000300' },
  { venue: 'XSHG', code: '000905' },
  { venue: 'XSHG', code: '000852' },
  { venue: 'XSHG', code: '000016' },
  { venue: 'BJSE', code: '899050' },
]

const ORIGIN = {
  provider: 'tencent',
  official: false,
  note: 'Tencent quote snapshot (public web data, not an official API)',
}

/** 这个文件管的数据集（别的走 pools.ts）。 */
export const isMarketDataset = (dataset: string): boolean => dataset === CN_SNAPSHOT.id || dataset === CN_INDICES.id

/** 5 分钟涨速（#2689）：缓冲在这个文件里，随全市场快照攒。 */
export const speedSpec = (): DatasetSpec =>
  describeDataset(CN_SPEED, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN })

export function ashareDatasetSpecs(): DatasetSpec[] {
  return [
    describeDataset(CN_SNAPSHOT, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN }),
    describeDataset(CN_INDICES, { refresh: { kind: 'interval', seconds: 5 }, origin: ORIGIN }),
  ]
}

/** 腾讯的行情时间（北京时间 YYYYMMDDHHMMSS）→ 毫秒 epoch。 */
export function stampTime(stamp: string): number {
  const [y, m, d, hh, mm, ss] = [0, 4, 6, 8, 10, 12].map((at, index) =>
    Number(stamp.slice(at, at + (index === 0 ? 4 : 2))),
  )
  return Date.UTC(y, m - 1, d, hh, mm, ss) - BEIJING
}

export type DatasetsOptions = {
  tencent: Tencent
  /** 最近一个盘后包（代码表）。 */
  latestPackage: () => Promise<PackageDay>
  now?: () => number
}

type Snapshot = { at: number; table: Promise<DatasetTable> }

export function createDatasets(options: DatasetsOptions) {
  const now = options.now ?? Date.now
  let snapshot: Snapshot | null = null
  let ring: MarketSample[] = []

  /** 一组品种的快照，按批问；有一批不行整组失败。 */
  async function quotesOf(symbols: readonly AshareSymbol[]): Promise<Map<string, TencentQuote>> {
    const all = new Map<string, TencentQuote>()
    for (let index = 0; index < symbols.length; index += QUOTE_BATCH)
      for (const [key, quote] of await options.tencent.quotes(symbols.slice(index, index + QUOTE_BATCH)))
        all.set(key, quote)
    return all
  }

  const table = (dataset: string, rows: DatasetTable['rows'], stamps: number[]): DatasetTable => {
    const fetchedAt = now()
    return {
      dataset,
      asOf: stamps.length > 0 ? Math.max(...stamps) : fetchedAt,
      availableAt: fetchedAt,
      source: { provider: 'tencent', fallback: false },
      rows,
    }
  }

  async function loadSnapshot(): Promise<DatasetTable> {
    const { rows: packageRows } = await options.latestPackage()
    const stocks = packageRows.flatMap((row) => {
      const instrument = toInstrument(row, row.name)
      return instrument?.board ? [{ symbol: row as AshareSymbol, name: row.name, board: instrument.board }] : []
    })
    const quotes = await quotesOf(stocks.map((stock) => stock.symbol))
    const stamps: number[] = []
    const rows = stocks.map(({ symbol, name, board }) => {
      const quote = quotes.get(tencentSymbol(symbol))
      if (quote) stamps.push(stampTime(quote.stamp))
      return {
        symbol: refOf(symbol),
        // 简称取腾讯快照里当日的（#2689 审查）：代码表来自盘后包，17:30 前是上一个交易日的，新股去掉 N / C 前缀、戴帽摘帽的当天还是旧名，
        // 盘中异动按简称认新股与 ST，用旧名会漏判涨跌停。快照漏掉的品种照旧用盘后包里的。
        name: quote?.name.trim() || name,
        board,
        last: quote?.last ?? null,
        changePercent: quote?.changePercent ?? null,
        open: quote?.open ?? null,
        high: quote?.high ?? null,
        low: quote?.low ?? null,
        prevClose: quote?.prevClose ?? null,
        amount: quote?.quoteVolume ?? null,
        volume: quote?.volume ?? null,
        turnoverRate: quote?.turnoverRate ?? null,
        volumeRatio: quote?.volumeRatio ?? null,
        marketCap: quote?.marketCap ?? null,
        floatMarketCap: quote?.floatMarketCap ?? null,
      }
    })
    const result = table(CN_SNAPSHOT.id, rows, stamps)
    // 5 分钟涨速的环形缓冲（#2689）：每取到一张全市场快照存一份（按表的行情时刻，同一时刻的覆盖），只留最近 10 分钟。
    // 有人看着（快照、涨速、盘中异动任一在刷新）才攒得起来；服务刚起或没人看时样本不足，涨速表照写攒了几分钟。
    ring = pushSample(ring, sampleOf(result.asOf, rows))
    return result
  }

  /** 缓存的全市场快照：盘中 60 秒、盘后 10 分钟内给同一张；失败的不留。 */
  function cachedSnapshot(): Promise<DatasetTable> {
    const at = now()
    const ttl = marketHours(at) ? LIVE_TTL : IDLE_TTL
    if (!snapshot || at - snapshot.at >= ttl) {
      const pending = loadSnapshot()
      const entry = { at, table: pending }
      snapshot = entry
      pending.catch(() => {
        if (snapshot === entry) snapshot = null
      })
    }
    return snapshot.table
  }

  async function indices(): Promise<DatasetTable> {
    const quotes = await quotesOf(INDICES)
    const stamps: number[] = []
    const rows = INDICES.map((symbol) => {
      const quote = quotes.get(tencentSymbol(symbol))
      if (quote) stamps.push(stampTime(quote.stamp))
      return {
        symbol: refOf(symbol),
        name: quote?.name ?? null,
        last: quote?.last ?? null,
        changePercent: quote?.changePercent ?? null,
        amount: quote?.quoteVolume ?? null,
      }
    })
    return table(CN_INDICES.id, rows, stamps)
  }

  /** 上游的错误换成带原因的 WireError（取不到不回空表）。 */
  const reasoned = async (load: () => Promise<DatasetTable>): Promise<DatasetTable> => {
    try {
      return await load()
    } catch (error) {
      if (!(error instanceof UpstreamError)) throw error
      throw new WireError('source_error', error.message, { code: error.failure, text: error.message })
    }
  }

  return {
    /** 走缓存的全市场快照（盘中异动聚合用，同 cn.snapshot 的缓存）。 */
    snapshot: (): Promise<DatasetTable> => reasoned(cachedSnapshot),
    /** 5 分钟涨速（cn.speed）：先取一次缓存的快照（过期就刷新、顺带存进缓冲），再按缓冲算。 */
    async speed(): Promise<DatasetTable> {
      const latest = await reasoned(cachedSnapshot)
      return { ...latest, dataset: CN_SPEED.id, rows: cnSpeedRows(ring, latest.rows) }
    },
    /** 不走缓存的全市场快照：竞价时段每分钟存一份用（auction.ts），缓存的 10 分钟会把竞价的数盖掉。 */
    fresh: (): Promise<DatasetTable> => reasoned(loadSnapshot),
    async query(dataset: string, params: Record<string, unknown>): Promise<DatasetTable> {
      if (dataset === CN_SNAPSHOT.id) {
        const parsed = CN_SNAPSHOT.params.safeParse(params)
        if (!parsed.success)
          throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
        const full = await reasoned(cachedSnapshot)
        const venue = parsed.data.venue
        return venue ? { ...full, rows: full.rows.filter((row) => String(row.symbol).endsWith(`.${venue}`)) } : full
      }
      if (dataset === CN_INDICES.id) {
        if (!CN_INDICES.params.safeParse(params).success) throw new WireError('invalid_request', '参数不对：没有参数')
        return reasoned(indices)
      }
      throw new WireError('not_found', `A 股公开数据没有数据集 ${dataset}`)
    },
  }
}
