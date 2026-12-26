// SPDX-License-Identifier: AGPL-3.0-only
// 集合竞价 cn.auction（#2166，标准定义在 market wire/cn/premarket.ts）：公开接口只在 09:15–09:25 给竞价的数，开盘后就是连续竞价的数了，
// 所以本机服务在这段时间每分钟存一份全市场快照（取数同 cn.snapshot，腾讯行情快照），存在每日存档里（archive.ts）键 cn.auction.HHMM，
// 之后的 cn.auction 从存档里算：最后一份快照的竞价价、竞价涨幅、竞价金额，加 09:20 之后新增的金额（lateAmount，本版的「抢筹」口径）。
// 没存过的日子回原因，不补、不插值、不拿开盘后的数顶。
// 未验证：这台机器连得上腾讯，但没在 09:15–09:25 这个时段里实测过它给的是不是竞价的撮合价与累计成交额（本版开发时在盘外）。
// 所以写存档前核对快照的行情时刻：不在当天 09:15 之后的（上游还给着昨天收盘的数）不存，不拿旧数冒充竞价；09:20 是 A 股竞价「不可撤单」的起点
// （深沪交易所的集合竞价规则，09:15–09:20 可申报可撤单，09:20–09:25 可申报不可撤单），所以 lateAmount 记的是撤不掉的那一段。
// 已知不对：2026-12-25 逐分钟实取，09:25 撮合之前累计成交额一直是 0，所以 lateAmount 等于全部竞价金额，不是「抢筹」；要改成按买一量算。
// 未匹配量见 cn.auctionQueue（只有挂在涨停价上的票）；竞价评分未做（规则待定，#1823）。

import { CN_AUCTION } from '@katanaview/market/wire/cn/premarket'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import type { Archive } from './archive.ts'
import { PoolUnavailableError, tradeDate } from './pools.ts'

const BEIJING = 8 * 3_600_000
const MINUTE = 60_000
/** 竞价快照的存档键前缀：cn.auction.0916 …… cn.auction.0925。 */
export const AUCTION_SNAPSHOT_PREFIX = 'cn.auction.'
/** 存快照的分钟：09:15 到 09:25（含），每分钟一份。 */
export const AUCTION_FIRST = 9 * 60 + 15
export const AUCTION_LAST = 9 * 60 + 25
/** 09:20：这之后的申报不能撤。 */
const NO_CANCEL = 9 * 60 + 20

/** 分钟数 → 存档键的后缀 HHMM。 */
export const auctionKey = (minute: number): string =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}${String(minute % 60).padStart(2, '0')}`

export const auctionSpec = (): DatasetSpec =>
  describeDataset(CN_AUCTION, {
    refresh: { kind: 'once' },
    origin: {
      provider: 'tencent',
      official: false,
      note: 'Built from per-minute snapshots this service saves between 09:15 and 09:25 (Tencent quote snapshot); days it was not running have no data',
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

export function createAuction(options: { archive: Archive; now?: () => number }) {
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
      const base = stored.find((item) => item.minute <= NO_CANCEL)
      const baseAmount = new Map(base?.table.rows.map((row) => [String(row.symbol), row.amount]))
      const rows = final.table.rows.map((row): DatasetRow => {
        const before = baseAmount.get(String(row.symbol))
        const late =
          typeof row.amount === 'number' && typeof before === 'number' && row.amount >= before
            ? row.amount - before
            : null
        return {
          symbol: row.symbol,
          name: row.name,
          board: row.board,
          price: row.last,
          changePercent: row.changePercent,
          amount: row.amount,
          volume: row.volume,
          lateAmount: base && base.minute !== final.minute ? late : null,
        }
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
