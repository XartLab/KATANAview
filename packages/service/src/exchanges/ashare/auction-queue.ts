// SPDX-License-Identifier: AGPL-3.0-only
// 集合竞价的涨停挂单（cn.auctionQueue，#3124）：竞价时段每分钟跟全市场快照（auction.ts）同一次请求里存一份
// 「挂在涨停价上的票，撮合了多少、还差多少没撮合」，读的时候拼成一只票一行。五档在竞价时段的意思见市场包 cn-auction-queue.ts。
// 上游只在 09:15–09:25 给这些数，那几分钟服务没开就没有，回原因，不补、不插值。跟 cn.auction 不同，竞价进行中就给今天已存的几份：
// 这一格就是要在 09:15 到 09:25 之间盯着看谁掉了。

import { atLimit, bookOf, queueRows, type QueueEntry, type QueueFrame } from '@katanaview/market/cn-auction-queue'
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { CN_AUCTION_QUEUE } from '@katanaview/market/wire/cn/premarket'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import type { Archive } from './archive.ts'
import { AUCTION_FIRST, AUCTION_LAST, auctionKey } from './auction.ts'
import { beijingDate } from './periods.ts'
import { PoolUnavailableError } from './pools.ts'
import type { TencentQuote } from './tencent.ts'

export const AUCTION_QUEUE_PREFIX = 'cn.auctionQueue.'
const BEIJING = 8 * 3_600_000

export const auctionQueueSpec = (): DatasetSpec =>
  describeDataset(CN_AUCTION_QUEUE, {
    refresh: { kind: 'interval', seconds: 30 },
    origin: {
      provider: 'tencent',
      official: false,
      note: 'Built from per-minute order-book snapshots this service saves between 09:15 and 09:25 (Tencent); days it was not running have no data',
    },
  })

/** 一分钟的全市场行情 → 存档里的一份：只留挂在涨停价上的票，量换成元。 */
export function queueSnapshot(
  stocks: readonly { symbol: string; name: string; quote: TencentQuote | undefined }[],
  table: Pick<DatasetTable, 'asOf' | 'availableAt' | 'source'>,
): DatasetTable {
  const opens = `${beijingDate(table.asOf).replaceAll('-', '')}0915`
  const rows = stocks.flatMap(({ symbol, name, quote }): QueueEntry[] => {
    // 逐只核对行情时刻：没更新的票还是上一个交易日收盘的数，涨停收盘的会被当成现在挂着。
    if (!quote || !(quote.stamp >= opens)) return []
    const book = bookOf(quote.auction, quote.last, quote.limitUp)
    if (!atLimit(book)) return []
    const { floatMarketCap, changePercent, last } = quote
    return [{ symbol, name, floatMarketCap, changePercent, matched: book.matched * last, rest: book.rest * last }]
  })
  const { asOf, availableAt, source } = table
  return { dataset: CN_AUCTION_QUEUE.id, asOf, availableAt, source, rows }
}

/** 看哪天：不写是最近一个开始竞价的交易日（交易日 09:15 起算今天）。 */
function queueDate(requested: string | undefined, at: number): string {
  const today = beijingDate(at)
  const local = new Date(at + BEIJING)
  const started = local.getUTCHours() * 60 + local.getUTCMinutes() >= AUCTION_FIRST
  const date = requested ?? (isTradingDay(today, 'cn') && started ? today : previousTradingDay(today, 'cn'))
  if (date > today || (date === today && !started))
    throw new PoolUnavailableError('not_ready', `${date} 的集合竞价还没开始`)
  if (!isTradingDay(date, 'cn')) throw new PoolUnavailableError('non_trading_day', `${date} 不是交易日`)
  return date
}

export function createAuctionQueue(options: { archive: Archive; now?: () => number }) {
  const now = options.now ?? Date.now
  return {
    async query(requested: string | undefined): Promise<DatasetTable> {
      const date = queueDate(requested, now())
      const frames: QueueFrame[] = []
      let latest: DatasetTable | null = null
      for (let minute = AUCTION_FIRST; minute <= AUCTION_LAST; minute++) {
        const table = await options.archive.read(date, `${AUCTION_QUEUE_PREFIX}${auctionKey(minute)}`)
        if (!table) continue
        latest = table
        frames.push({ minute: minute - AUCTION_FIRST, entries: table.rows as unknown as QueueEntry[] })
      }
      if (!latest)
        throw new PoolUnavailableError(
          'source_unsupported',
          `本机服务没有存 ${date} 的竞价挂单（上游只在 09:15–09:25 给，那段时间服务要开着）`,
        )
      return { ...latest, rows: queueRows(frames) }
    },
  }
}
