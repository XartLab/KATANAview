// SPDX-License-Identifier: AGPL-3.0-only
// A 股公开数据提供的数据集（能力 query，#462，决策记录 0030）：这里把腾讯行情快照换成标准字段。
// 标准定义在市场包 wire/cn/market.ts。涨停四池在 pools.ts（东方财富）。
// - cn.snapshot 全市场快照：代码表来自最近的通达信盘后包（directory.ts），股票才进（ETF、指数不进），每 50 只一批问腾讯快照。
//   腾讯每批至少隔 150 毫秒，五千多只要二十来秒，所以整张表缓存：盘中 60 秒、盘后 10 分钟内再要就给缓存的；同时来的请求共用一次。
//   有一批取不到整张就失败，写原因，不拼残缺的表冒充全市场；批里回了、但漏掉的品种（腾讯对不认识的代码不给条目）照样占一行，行情各列是空（null），
//   不悄悄少行。
// - cn.indices 主要指数：一批问完；漏掉的同样占一行、各列空着。写了交易日（date）是那天的日 K（#2755，明日验证判指数用）：
//   每只指数取到那天为止的两根日 K（同一套 K 线取数，腾讯、北交所与备源东方财富），收盘点位 = 那天收盘，涨跌幅 = 收 ÷ 前一根收 − 1
//   （市场包 cn-next-day.ts 的 indexDayRow）；腾讯日 K 没有成交额（tencent.ts），成交额空着、判成交额的条件写「无法核对」。
//   哪只是哪家给的如实写进表的来源（indexDaySource）：北证 50 只有东方财富，沪深指数腾讯失败转东方财富。
//   那天还没有日 K 的指数占一行、各列空着，不拿前一天顶。
// 时间：asOf 是这张表里最新的行情时间（腾讯的第 30 位，北京时间），availableAt 是取到的时刻。
// 名字、列名的英文源文见 wire/cn/market.ts（决策记录 0034）；取不到的原因照这个连接器别处的写法用中文。

import { matchedShares } from '@katanaview/market/cn-auction-queue'
import { indexDayRow, type DayClose } from '@katanaview/market/cn-next-day'
import { isTradingDay } from '@katanaview/market/rules'
import { CN_INDICES, CN_SNAPSHOT } from '@katanaview/market/wire/cn/market'
import { CN_SPEED } from '@katanaview/market/wire/cn/signals'
import {
  cnSpeedRows,
  pushSample,
  sampleOf,
  speedNotOpen,
  speedSlot,
  type MarketSample,
} from '@katanaview/market/cn-speed'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import type { PackageDay } from './directory.ts'
import { isBackground } from '../../priority.ts'
import { UpstreamError } from '../http.ts'
import { beijingDate, marketHours } from './periods.ts'
import { PoolUnavailableError } from './pools.ts'
import { refOf, toInstrument, tencentSymbol, type AshareSymbol } from './symbols.ts'
import { queueSnapshot } from './auction-queue.ts'
import type { NearSnapshot } from './near-limit.ts'
import { createTableCache } from './table-cache.ts'
import { QUOTE_BATCH, type Tencent, type TencentQuote } from './tencent.ts'

const BEIJING = 8 * 3_600_000
/** 全市场快照的缓存多久过期：盘中 60 秒、盘后 10 分钟（情绪分的行情输入 market-input.ts 用同一对）。 */
export const LIVE_TTL = 60_000
export const IDLE_TTL = 600_000
/** 指数：看板一屏有好几格同一刻各要一次，几秒内给同一张，不各问一遍腾讯。 */
const INDEX_TTL = 5_000
/** 往日的指数收盘不会变；没取全的隔这么久再补。九只一只一请求，不缓存的话换一页就重问一遍，自己把腾讯问到限流。 */
const PAST_INDEX_TTL = 600_000

/** 主要指数（腾讯写法的代码段见 symbols.ts）。 */
/** 主要指数（cn.indices 的九只，次序就是表里的次序）；日序列存档也按它存这几只的分时（day-series.ts，#2661）。 */
export const INDICES: readonly AshareSymbol[] = [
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

/** 一只指数的日 K 与来源：provider 是给柱的那家，fallback 是首选（腾讯）没取到、转用了备源。 */
export type IndexBars = { bars: DayClose[]; provider: string; fallback: boolean }

/**
 * 指数日 K 表的来源（#2757 审）：九只各自是哪家给的，如实写进表里，稿件冻结引用时照它写来源。
 * 全是腾讯首选给的是腾讯；有一只不是（北证 50 只有东方财富、沪深指数腾讯失败转东方财富），来源写几家（tencent+eastmoney），
 * 标备用来源，口径差写哪几只是东方财富给的。东方财富与腾讯的日 K 都是不复权收盘，收盘点位一样；差在成交额（腾讯不给，这里两家都不填）。
 */
export function indexDaySource(
  parts: readonly { symbol: string; provider: string; fallback: boolean }[],
): DatasetTable['source'] {
  const providers = [...new Set(parts.map((part) => part.provider))]
  const others = parts.filter((part) => part.provider !== 'tencent' || part.fallback)
  if (others.length === 0) return { provider: 'tencent', fallback: false }
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 口径差的原文直接给人看（角标弹层），同下一句，不进界面的翻译
  const list = others.map((part) => `${part.symbol}（${part.provider}${part.fallback ? '，腾讯没取到转用' : ''}）`)
  return {
    provider: providers.join('+'),
    fallback: true,
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 口径差的原文跟取不到的原因一样直接给人看（角标弹层），不进界面的翻译
    difference: `这几只的日 K 不是腾讯给的：${list.join('、')}；收盘同为交易所不复权收盘`,
  }
}

export type DatasetsOptions = {
  tencent: Tencent
  /** 最近一个盘后包（代码表）。 */
  latestPackage: () => Promise<PackageDay>
  /** 一只指数到 date 为止的最近两根日 K（不复权）与它是哪家给的；不给就不认交易日参数。 */
  indexBars?: (symbol: string, date: string) => Promise<IndexBars>
  now?: () => number
}

/** 一次全市场行情拼出来的三样：快照、竞价挂单、带原始行情的股票（near-limit.ts 挑离涨停近的）。 */
type Loaded = { table: DatasetTable; queue: DatasetTable; near: NearSnapshot }
type Snapshot = { at: number; background: boolean; busy: boolean; loaded: Promise<Loaded> }

export async function snapshotQuery(
  params: Record<string, unknown>,
  load: () => Promise<DatasetTable>,
): Promise<DatasetTable> {
  const parsed = CN_SNAPSHOT.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const full = await load()
  const venue = parsed.data.venue
  return venue ? { ...full, rows: full.rows.filter((row) => String(row.symbol).endsWith(`.${venue}`)) } : full
}

export function createDatasets(options: DatasetsOptions) {
  const now = options.now ?? Date.now
  let snapshot: Snapshot | null = null
  const cachedIndices = createTableCache(now)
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

  async function loadSnapshot(auction = false): Promise<Loaded> {
    const { rows: packageRows } = await options.latestPackage()
    const stocks = packageRows.flatMap((row) => {
      const instrument = toInstrument(row, row.name)
      return instrument?.board ? [{ symbol: row as AshareSymbol, name: row.name, board: instrument.board }] : []
    })
    const quotes = await quotesOf(stocks.map((stock) => stock.symbol))
    const stamps: number[] = []
    const day = auction ? beijingDate(now()).replaceAll('-', '') : null
    const opens = day && `${day}0915`
    // 09:25 第一份行情可能还没撮合。当天已有成交后，零成交股的买一也是余单。
    let settled = false
    if (day) {
      const close = `${day}0925`
      for (const quote of quotes.values()) {
        if (quote.stamp >= close && quote.auction.volume > 0) {
          settled = true
          break
        }
      }
    }
    const rows = stocks.map(({ symbol, name, board }) => {
      const quote = quotes.get(tencentSymbol(symbol))
      if (quote) stamps.push(stampTime(quote.stamp))
      return {
        symbol: refOf(symbol),
        // 简称取快照里当日的：代码表来自盘后包，17:30 前是上一个交易日的，新股去掉 N / C、戴帽摘帽当天还是旧名，会漏判涨跌停。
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
        ...(opens ? { matched: quote && quote.stamp >= opens ? matchedShares(quote.auction, settled) : null } : {}),
        turnoverRate: quote?.turnoverRate ?? null,
        volumeRatio: quote?.volumeRatio ?? null,
        marketCap: quote?.marketCap ?? null,
        floatMarketCap: quote?.floatMarketCap ?? null,
      }
    })
    const snapshotTable = table(CN_SNAPSHOT.id, rows, stamps)
    // 5 分钟涨速的缓冲（cn-speed.ts）：每取到一张快照存一份。有面板在看快照、涨速或盘中异动才攒得起来，没人看就样本不足。
    ring = pushSample(ring, sampleOf(snapshotTable.asOf, rows))
    const queue = queueSnapshot(
      stocks.map(({ symbol, name }) => ({
        symbol: refOf(symbol),
        name,
        quote: quotes.get(tencentSymbol(symbol)),
      })),
      snapshotTable,
    )
    const near: NearSnapshot = {
      asOf: snapshotTable.asOf,
      availableAt: snapshotTable.availableAt,
      stocks: stocks.flatMap(({ symbol, name }) => {
        const quote = quotes.get(tencentSymbol(symbol))
        return quote ? [{ symbol, name, quote }] : []
      }),
    }
    return { table: snapshotTable, queue, near }
  }

  /** 缓存的全市场快照：盘中 60 秒、盘后 10 分钟内给同一张；失败的不留。 */
  function cachedSnapshot(): Promise<Loaded> {
    const at = now()
    // 收盘前一刻取的也按盘中算过期：不然 14:59 的数会当成收盘的用到 15:09。
    const live = marketHours(at) || (snapshot !== null && marketHours(snapshot.at))
    // 一百多个请求，慢的时候一遍不止 60 秒：没取完不叠着再起一遍；后台起的那次过了期，前台不跟着等（同 table-cache.ts）。
    const background = isBackground()
    const waits = snapshot !== null && snapshot.busy && (background || !snapshot.background)
    // 开盘前取的那份到了盘中就作废：它的行情时间还是开盘前的（或上一交易日的），不能再顶 60 秒。
    const opened = snapshot !== null && speedSlot(snapshot.at) === null && speedSlot(at) !== null
    if (!snapshot || (!waits && (opened || at - snapshot.at >= (live ? LIVE_TTL : IDLE_TTL)))) {
      const pending = loadSnapshot()
      const entry = { at, background, busy: true, loaded: pending }
      snapshot = entry
      pending.then(
        () => {
          entry.busy = false
        },
        () => {
          if (snapshot === entry) snapshot = null
        },
      )
    }
    return snapshot.loaded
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

  /** 指数某个交易日的日 K 读数，一只一行（次序同 INDICES）。 */
  async function indexDay(date: string): Promise<DatasetTable> {
    const load = options.indexBars
    if (!load) throw new PoolUnavailableError('source_unsupported', '这个连接不给指数往日的日 K')
    const today = beijingDate(now())
    if (date > today) throw new PoolUnavailableError('not_ready', `${date} 的日 K 还没出`)
    if (!isTradingDay(date, 'cn')) throw new PoolUnavailableError('non_trading_day', `${date} 不是交易日`)
    // 日 K 里没有名字，从现价快照补；快照没取到就空着，不为它丢掉收盘。
    const names = new Map(
      (await cachedIndices(CN_INDICES.id, INDEX_TTL, indices).catch(() => null))?.rows.map((row) => [
        row.symbol,
        row.name,
      ]),
    )
    const rows = []
    const parts: { symbol: string; provider: string; fallback: boolean }[] = []
    const lost: { symbol: string; error: UpstreamError }[] = []
    // 一只一只取：K 线走腾讯的串行请求口（http.ts），并发也是排队。
    for (const symbol of INDICES) {
      const ref = refOf(symbol)
      // 一只没取到不丢整张：北证 50 只有东方财富给，那边断了别的照画，缺的写进来源。
      const loaded = await load(ref, date).catch((error: unknown) => {
        if (!(error instanceof UpstreamError)) throw error
        lost.push({ symbol: ref, error })
        return null
      })
      if (loaded) parts.push({ symbol: ref, provider: loaded.provider, fallback: loaded.fallback })
      const day = loaded && indexDayRow(loaded.bars, date)
      rows.push({
        symbol: ref,
        name: names.get(ref) ?? null,
        last: day?.last ?? null,
        changePercent: day?.changePercent ?? null,
        amount: day?.amount ?? null,
      })
    }
    const asOf = Math.min(now(), Date.parse(`${date}T15:00:00+08:00`))
    if (lost.length === INDICES.length) throw lost[0]!.error
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 取不到的原因原文直接给人看（角标弹层），不进界面的翻译
    const missing = lost.map(({ symbol, error }) => `${symbol} 的日 K 没取到：${error.message}`)
    const source = { ...indexDaySource(parts), ...(missing.length > 0 ? { incomplete: missing.join('; ') } : {}) }
    return { dataset: CN_INDICES.id, asOf, availableAt: now(), source, rows }
  }

  /** 上游的错误换成带原因的 WireError（取不到不回空表）。 */
  const reasoned = async <T>(load: () => Promise<T>): Promise<T> => {
    try {
      return await load()
    } catch (error) {
      if (!(error instanceof UpstreamError)) throw error
      throw new WireError('source_error', error.message, { code: error.failure, text: error.message })
    }
  }

  return {
    /** 走缓存的全市场快照（盘中异动聚合用，同 cn.snapshot 的缓存）。 */
    snapshot: async (): Promise<DatasetTable> => (await reasoned(cachedSnapshot)).table,
    /** 5 分钟涨速（cn.speed）：先取一次缓存的快照（过期就刷新、顺带存进缓冲），再按缓冲算。 */
    async speed(): Promise<DatasetTable> {
      const latest = (await reasoned(cachedSnapshot)).table
      const closed = speedNotOpen(latest.asOf, now())
      if (closed) throw closed
      return { ...latest, dataset: CN_SPEED.id, rows: cnSpeedRows(ring, latest.rows, latest.asOf) }
    },
    /**
     * 不走缓存的全市场快照：竞价时段每分钟存一份用（auction.ts），缓存的 10 分钟会把竞价的数盖掉。
     * queue 是同一次请求里挂在涨停价上的票（auction-queue.ts）。
     */
    fresh: () => reasoned(() => loadSnapshot(true)),
    /** 带原始行情的全市场股票，跟 cn.snapshot 同一份缓存。 */
    near: async () => (await reasoned(cachedSnapshot)).near,
    async query(dataset: string, params: Record<string, unknown>): Promise<DatasetTable> {
      if (dataset === CN_SNAPSHOT.id) return snapshotQuery(params, async () => (await reasoned(cachedSnapshot)).table)
      if (dataset === CN_INDICES.id) {
        const parsed = CN_INDICES.params.safeParse(params)
        if (!parsed.success)
          throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
        const { date } = parsed.data
        return reasoned(
          date === undefined
            ? () => cachedIndices(CN_INDICES.id, INDEX_TTL, indices)
            : () => cachedIndices(date, date < beijingDate(now()) ? PAST_INDEX_TTL : INDEX_TTL, () => indexDay(date)),
        )
      }
      throw new WireError('not_found', `A 股公开数据没有数据集 ${dataset}`)
    },
  }
}
