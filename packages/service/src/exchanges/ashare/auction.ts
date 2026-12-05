// SPDX-License-Identifier: AGPL-3.0-only
// 集合竞价 cn.auction（#2166，标准定义在 market wire/cn/premarket.ts）：公开接口只在 09:15–09:25 给竞价的数，开盘后就是连续竞价的数了，
// 所以本机服务在这段时间每分钟存一份全市场快照（取数同 cn.snapshot，腾讯行情快照），存在每日存档里（archive.ts）键 cn.auction.HHMM，
// 之后的 cn.auction 从存档里算：最后一份快照的竞价价、竞价涨幅、竞价金额，加 09:20 之后新增的金额（lateAmount，本版的「抢筹」口径）；
// #2666 起再叠题材（上一交易日涨停原因）、昨日连板（昨日涨停池）、竞价涨停、逐分钟走势与当日 / 次日收益（全市场日线存档），算法在市场包 cn-auction.ts。
// 这几样各自取不到时那几列是 null，不拖累整张表。
// 没存过的日子回原因，不补、不插值、不拿开盘后的数顶。
// 未验证：这台机器连得上腾讯，但没在 09:15–09:25 这个时段里实测过它给的是不是竞价的撮合价与累计成交额（本版开发时在盘外）。
// 所以写存档前核对快照的行情时刻：不在当天 09:15 之后的（上游还给着昨天收盘的数）不存，不拿旧数冒充竞价；09:20 是 A 股竞价「不可撤单」的起点
// （深沪交易所的集合竞价规则，09:15–09:20 可申报可撤单，09:20–09:25 可申报不可撤单），所以 lateAmount 记的是撤不掉的那一段。
// 未做：未匹配量（存档的快照是 cn.snapshot 的列，上游没有买一卖一量；要五档盘口，没验证竞价时段的盘口字段）、竞价评分（规则待定，#1823）。

import { AUCTION_FIRST, AUCTION_LAST, auctionRows, type AuctionReturns } from '@katanaview/market/cn-auction'
import { CN_AUCTION } from '@katanaview/market/wire/cn/premarket'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import type { Archive } from './archive.ts'
import { PoolUnavailableError, tradeDate } from './pools.ts'

const BEIJING = 8 * 3_600_000
const MINUTE = 60_000
/** 竞价快照的存档键前缀：cn.auction.0916 …… cn.auction.0925。 */
export const AUCTION_SNAPSHOT_PREFIX = 'cn.auction.'

/** 分钟数 → 存档键的后缀 HHMM。 */
export const auctionKey = (minute: number): string =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}${String(minute % 60).padStart(2, '0')}`

export const auctionSpec = (): DatasetSpec =>
  describeDataset(CN_AUCTION, {
    // 当天的「当日」「开盘买到收盘」是现价的，要跟着刷新；往日的每次读同一份存档，刷新也不多问上游。
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'tencent',
      official: false,
      note: 'Built from per-minute snapshots this service saves between 09:15 and 09:25 (Tencent quote snapshot); days it was not running have no data. Themes are the previous day limit-up reasons (THS), returns come from the local daily bar archive',
    },
  })

/** 一份快照存档前的核对：行情时刻要在当天 09:15 之后，否则是上游还给着旧数。 */
export function checkAuctionSnapshot(date: string, table: DatasetTable): void {
  const opens = Date.parse(`${date}T00:00:00Z`) - BEIJING + AUCTION_FIRST * MINUTE
  if (table.asOf < opens)
    throw new Error(
      `竞价快照的行情时刻 ${new Date(table.asOf + BEIJING).toISOString().slice(0, 19)}（北京时间）早于 ${date} 09:15，上游还没给竞价的数，不存`,
    )
}

/** 叠在竞价榜上的几样（index.ts 接上游与存档）；每样取不到抛错或给 null，那几列就是 null。 */
export type AuctionExtras = {
  /** 那天的昨日连板数（昨日涨停池的 prevStreak）。 */
  prevStreaks?: (date: string) => Promise<ReadonlyMap<string, number> | null>
  /** 那天能用的题材：上一个交易日的涨停原因。 */
  themes?: (date: string) => Promise<ReadonlyMap<string, string> | null>
  /** 这只票那天的涨跌幅与最小价位。 */
  limitOf?: (symbol: string, name: string, date: string) => { percent: number; tick: number } | null
  /** 那天的收益对照（往日读日线存档，当天读现价）。 */
  returns?: (
    date: string,
  ) => Promise<((symbol: string, auctionPrice: number | null, row: DatasetRow) => AuctionReturns) | null>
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
  return {
    async query(requested: string | undefined): Promise<DatasetTable> {
      const date = tradeDate(requested, now())
      const stored: { minute: number; table: DatasetTable }[] = []
      for (let minute = AUCTION_LAST; minute >= AUCTION_FIRST; minute--) {
        const table = await options.archive.read(date, `${AUCTION_SNAPSHOT_PREFIX}${auctionKey(minute)}`)
        if (table) stored.push({ minute, table })
      }
      const final = stored[0]
      if (!final)
        throw new PoolUnavailableError(
          'source_unsupported',
          `本机服务没有存 ${date} 的竞价快照（上游只在 09:15–09:25 给竞价的数，那段时间服务没开着或取数失败的日子补不回来）`,
        )
      const [prevStreaks, themes, returns] = await Promise.all([
        settle(options.prevStreaks && (() => options.prevStreaks!(date))),
        settle(options.themes && (() => options.themes!(date))),
        settle(options.returns && (() => options.returns!(date))),
      ])
      const rows = auctionRows({
        snapshots: stored.map(({ minute, table }) => ({ minute, rows: table.rows })),
        prevStreaks,
        themes,
        limitOf: (symbol, name) => options.limitOf?.(symbol, name, date) ?? null,
        returnsOf: (symbol, price, row) =>
          returns?.(symbol, price, row) ?? { fromOpen: null, dayChange: null, nextChange: null },
      })
      return {
        dataset: CN_AUCTION.id,
        asOf: final.table.asOf,
        availableAt: final.table.availableAt,
        source: { provider: 'tencent', fallback: false },
        rows,
      }
    },
  }
}
