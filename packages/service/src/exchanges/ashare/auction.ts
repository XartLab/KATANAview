// SPDX-License-Identifier: AGPL-3.0-only
// 集合竞价 cn.auction（#2166，标准定义在 market wire/cn/premarket.ts）：公开接口只在 09:15–09:25 给竞价的数，开盘后就是连续竞价的数了，
// 所以本机服务在这段时间每分钟存一份全市场快照（取数同 cn.snapshot，腾讯行情快照），存在每日存档里（archive.ts）键 cn.auction.HHMM，
// 之后的 cn.auction 从存档里算：最后一份快照的竞价价、竞价涨幅、竞价金额，加 09:20 之后新增的金额（lateAmount，本版的「抢筹」口径）；
// #2666 起再叠题材（上一交易日涨停原因）、昨日连板（昨日涨停池）、竞价涨跌停、逐分钟走势与当日 / 次日收益（全市场日线存档），
// 算法在市场包 cn-auction.ts（模拟源跑同一份）；这几样各自取不到时只空那几列，不拖累整张表。竞价对照 cn.auctionRecap 由同一张表算。
// 没存过的日子回原因，不补、不插值、不拿开盘后的数顶。竞价进行中（09:15–09:25）取今天，给已存的几份。
// 未验证：这台机器连得上腾讯，但没在 09:15–09:25 这个时段里实测过它给的是不是竞价的撮合价与累计成交额（本版开发时在盘外）。
// 所以写存档前核对快照的行情时刻：不在当天 09:15 之后的（上游还给着昨天收盘的数）不存，不拿旧数冒充竞价；09:20 是 A 股竞价「不可撤单」的起点
// （深沪交易所的集合竞价规则，09:15–09:20 可申报可撤单，09:20–09:25 可申报不可撤单），所以 lateAmount 记的是撤不掉的那一段。
// 已知不对：2026-12-25 逐分钟实取，09:25 撮合之前累计成交额一直是 0，所以 lateAmount 等于全部竞价金额，不是「抢筹」；要改成按买一量算。
// 未匹配量见 cn.auctionQueue（只有挂在涨停价上的票）。未做：全市场的未匹配量（存档的快照是 cn.snapshot 的列，没有买一卖一量）、竞价评分（规则待定，#1823）。

import {
  auctionSnapshotState,
  hasTurnover,
  AUCTION_FIRST,
  AUCTION_LAST,
  auctionDay,
  auctionRecapRows,
  auctionRows,
  type AuctionLimit,
  type AuctionReturns,
} from '@katanaview/market/cn-auction'
import type { Instrument } from '@katanaview/market/instruments'
import { isTradingDay } from '@katanaview/market/rules'
import { CN_AUCTION, CN_AUCTION_RECAP } from '@katanaview/market/wire/cn/premarket'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import type { Archive } from './archive.ts'
import { PoolUnavailableError } from './pools.ts'

export { AUCTION_FIRST, AUCTION_LAST }

const BEIJING = 8 * 3_600_000
const MINUTE = 60_000
/** 竞价快照的存档键前缀：cn.auction.0916 …… cn.auction.0925。 */
export const AUCTION_SNAPSHOT_PREFIX = 'cn.auction.'

/** 分钟数 → 存档键的后缀 HHMM。 */
export const auctionKey = (minute: number): string =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}${String(minute % 60).padStart(2, '0')}`

const ORIGIN = {
  provider: 'tencent',
  official: false,
  note: 'Built from per-minute snapshots this service saves between 09:15 and 09:25 (Tencent quote snapshot); days it was not running have no data. Themes are the previous day limit-up reasons (THS); returns come from the local daily bar archive, or the live snapshot before 15:05',
} as const

// 当天的「全天」「开盘买到收盘」是现价的，要跟着刷新；往日每次读同一份存档，刷新也不多问上游。60 秒：同 cn.snapshot 在盘中的刷新间隔量级。
export const auctionSpec = (): DatasetSpec =>
  describeDataset(CN_AUCTION, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN })

export const auctionRecapSpec = (): DatasetSpec =>
  describeDataset(CN_AUCTION_RECAP, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN })

/** 一份快照存档前的核对：行情时刻要在当天 09:15 之后，否则是上游还给着旧数。 */
export function checkAuctionSnapshot(date: string, table: DatasetTable): void {
  const opens = Date.parse(`${date}T00:00:00Z`) - BEIJING + AUCTION_FIRST * MINUTE
  if (table.asOf < opens)
    throw new Error(
      `竞价快照的行情时刻 ${new Date(table.asOf + BEIJING).toISOString().slice(0, 19)}（北京时间）早于 ${date} 09:15，上游还没给竞价的数，不存`,
    )
}

/**
 * 并进竞价榜的一样数据：值，加它拿得到的时刻（availableAt，同 DatasetTable 的口径）。整表的 availableAt 取快照与并进来的各样里最晚的那个：
 * 并了盘中现价、次日收盘的表，不能还写成 09:25 就拿得到（#2668 评审，PIT 口径）。
 */
export type AuctionExtra<T> = { value: T; availableAt: number }

/** 叠在竞价榜上的几样（index.ts 接上游与存档）；每样取不到抛错或给 null，那几列就是 null，也不算进整表的 availableAt。 */
export type AuctionExtras = {
  /** 那天的昨日连板数（昨日涨停池的 prevStreak）。 */
  prevStreaks?: (date: string) => Promise<AuctionExtra<ReadonlyMap<string, number>> | null>
  /** 那天能用的题材：上一个交易日的涨停原因。 */
  themes?: (date: string) => Promise<AuctionExtra<ReadonlyMap<string, string>> | null>
  /** 那天每只票的涨跌停口径（幅度、最小价位、昨收）；新股不设涨跌幅、确认不了是不是新股的给 null。 */
  limits?: (date: string) => Promise<AuctionExtra<(symbol: string, name: string) => AuctionLimit | null> | null>
  /** 那天的收益对照（往日读日线存档，当天读现价）。 */
  returns?: (date: string) => Promise<AuctionExtra<(symbol: string, openPrice: number | null) => AuctionReturns> | null>
}

/** 日线存档里的一只票（day-bars-calc 的 Series 里用到的几样）。 */
type ListedSeries = { ref: string; close: Float64Array; prev: Float64Array }

/**
 * 这只票在存档里头一次有收盘的交易日（竞价榜与竞价基准共用这一份上市日判法）；存档里一天收盘都没有是 null。
 * atHead：存档头一天就在，上市日只知道不晚于这一天。
 */
export function firstQuoteDay(
  matrix: { calendar: readonly string[]; stored: readonly boolean[] },
  close: Float64Array,
): { date: string; index: number; atHead: boolean } | null {
  const firstStored = matrix.stored.indexOf(true)
  const first = close.findIndex((value) => Number.isFinite(value) && value > 0)
  if (firstStored < 0 || first < 0) return null
  const index = Math.max(first, firstStored)
  return { date: matrix.calendar[index], index, atHead: index === firstStored }
}

/**
 * 由全市场日线存档定每只票那天的涨跌停口径（#2668 评审：新股上市头几天不设涨跌幅，没有上市日就会按普通幅度判，上市第二天涨 100% 被标涨停）。
 * - 上市日：这只票在存档里头一次有收盘的那天；存档头一天就在的，只知道「不晚于存档头一天」，按存档头一天算——
 *   规则表算出来那天还在不设涨跌幅的窗口里，就说明确认不了，给 null；窗口早过了，就是老股。
 * - 存档里没有这只票（刚上市还没进存档、或存档没回补）：确认不了，给 null，不按普通幅度判。
 * - 昨收：那天存了档就用那天的昨收（交易所给的除权参考价），否则不给，由竞价价反推（有歧义判不了）。
 * instrumentOf 由调用方给（代码 → 品种，含板块与 ST），rulesOf 是规则表（rulesFor）。
 */
export function matrixLimits(
  matrix: { calendar: readonly string[]; stored: readonly boolean[]; series: readonly ListedSeries[] },
  date: string,
  instrumentOf: (ref: string, name: string) => Instrument | null,
  rulesOf: (instrument: Instrument, date: string) => { priceLimitPercent: number | null } | null,
): (symbol: string, name: string) => AuctionLimit | null {
  const at = matrix.calendar.indexOf(date)
  const byRef = new Map(matrix.series.map((series) => [series.ref, series]))
  return (symbol, name) => {
    const series = byRef.get(symbol)
    const instrument = instrumentOf(symbol, name)
    const first = series && firstQuoteDay(matrix, series.close)
    if (!series || !instrument || !first) return null
    const listedOn = first.date
    const rules = rulesOf({ ...instrument, listedOn }, date)
    if (!rules || rules.priceLimitPercent === null) return null
    const prev = at >= 0 && matrix.stored[at] ? series.prev[at] : Number.NaN
    return {
      percent: rules.priceLimitPercent,
      tick: instrument.tickSize,
      ...(Number.isFinite(prev) && prev! > 0 ? { prevClose: prev } : {}),
    }
  }
}

const settle = async <T>(load: (() => Promise<T | null>) | undefined): Promise<T | null> => {
  if (!load) return null
  try {
    return await load()
  } catch {
    return null
  }
}

export function createAuction(options: { archive: Archive; now?: () => number } & AuctionExtras) {
  const now = options.now ?? Date.now
  async function load(requested: string | undefined): Promise<{ table: DatasetTable; minute: number; date: string }> {
    const day = auctionDay(requested, now(), (date) => isTradingDay(date, 'cn'))
    if ('reason' in day)
      throw new PoolUnavailableError(
        'not_ready',
        day.reason === 'before'
          ? `还没到 ${day.date} 的集合竞价（09:15 开始）`
          : `${day.date} 还没到，没有这一天的竞价`,
      )
    const { date } = day
    const stored: { minute: number; table: DatasetTable }[] = []
    for (let minute = day.through; minute >= AUCTION_FIRST; minute--) {
      const table = await options.archive.read(date, `${AUCTION_SNAPSHOT_PREFIX}${auctionKey(minute)}`)
      if (table) stored.push({ minute, table })
    }
    const final = stored[0]
    if (!final)
      throw new PoolUnavailableError(
        day.through < AUCTION_LAST ? 'not_ready' : 'source_unsupported',
        day.through < AUCTION_LAST
          ? `${date} 的集合竞价刚开始，本机服务每分钟存一份快照，第一份还没存好`
          : `本机服务没有存 ${date} 的竞价快照（上游只在 09:15–09:25 给竞价的数，那段时间服务没开着或取数失败的日子补不回来）`,
      )
    const [prevStreaks, themes, limits, returns] = await Promise.all([
      settle(options.prevStreaks && (() => options.prevStreaks!(date))),
      settle(options.themes && (() => options.themes!(date))),
      settle(options.limits && (() => options.limits!(date))),
      settle(options.returns && (() => options.returns!(date))),
    ])
    const rows = auctionRows({
      snapshots: stored.map(({ minute, table }) => ({ minute, rows: table.rows })),
      prevStreaks: prevStreaks?.value ?? null,
      themes: themes?.value ?? null,
      limitOf: (symbol, name) => limits?.value(symbol, name) ?? null,
      returnsOf: (symbol, price) =>
        returns?.value(symbol, price) ?? {
          fromOpen: null,
          dayChange: null,
          nextChange: null,
          dayNote: null,
          nextNote: null,
        },
    })
    // 整表拿得到的时刻：快照与并进来的各样里最晚的（取不到的那几样没并进来，不算）。
    const availableAt = Math.max(
      final.table.availableAt,
      ...[prevStreaks, themes, limits, returns].flatMap((extra) => (extra ? [extra.availableAt] : [])),
    )
    const table: DatasetTable = {
      dataset: CN_AUCTION.id,
      asOf: final.table.asOf,
      availableAt,
      source: { provider: 'tencent', fallback: false },
      rows,
    }
    return { table, minute: final.minute, date }
  }
  const query = async (requested: string | undefined): Promise<DatasetTable> => (await load(requested)).table
  return {
    query,
    /** 竞价对照：同一天的竞价榜算风向标与参照两组（cn-auction.ts 的 auctionRecapRows），时刻同竞价榜。 */
    async recap(requested: string | undefined): Promise<DatasetTable> {
      const { table, minute, date } = await load(requested)
      const matched = table.rows.some(hasTurnover)
      if (minute < AUCTION_LAST || !matched) {
        const open = auctionSnapshotState(table.asOf, now(), matched).state !== 'missed'
        throw new PoolUnavailableError(
          open ? 'not_ready' : 'source_unsupported',
          open
            ? `${date} 的集合竞价 09:25 才出结果，对照还算不了`
            : `本机服务没有存到 ${date} 09:25 的竞价结果（最后一份是 ${auctionKey(minute).slice(0, 2)}:${auctionKey(minute).slice(2)}，那时委托没撮合、成交额是 0），对照算不了`,
        )
      }
      return { ...table, dataset: CN_AUCTION_RECAP.id, rows: auctionRecapRows(table.rows) }
    },
  }
}
