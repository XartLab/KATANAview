// SPDX-License-Identifier: AGPL-3.0-only
// 快要封板的票（cn.nearLimit，#2453 第 2 块「冲板监控」）：当天最高价离涨停价到过 NEAR_WINDOW 以内的票，每分钟离涨停还差多少。
// - 挑票：跟 cn.snapshot 同一次全市场行情（datasets.ts，盘中 60 秒一份），不另外扫一遍市场。
// - 过程：一只票第一次进来时取一次腾讯分时（一次给最近 5 个交易日，只用今天），之后每分钟接全市场行情里的那一点；
//   中间断了两分钟以上（没人看、服务刚开）再取一次分时，所以中途打开也有从 09:30 起的全程。收盘后再取一次，换成定了的分钟价。
//   2026-12-25 实测 105 只，一只一只问（腾讯的请求口串行、至少隔 150 毫秒）约 20 秒。
// - 往日：上游只给最近 5 天的分时，又不给往日的最高价，所以只有存过档的日子有；收盘后定时存一份（daily.ts）。

import { NEAR_WINDOW, nearGap, nearMinute, nearTrail, type NearPrice } from '@katanaview/market/cn-near-limit'
import { CN_NEAR_LIMIT } from '@katanaview/market/wire/cn/near-limit'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import type { Archive } from './archive.ts'
import { beijingDate } from './periods.ts'
import { PoolUnavailableError, tradeDate } from './pools.ts'
import { refOf, type AshareSymbol } from './symbols.ts'
import { createTableCache } from './table-cache.ts'
import type { Tencent, TencentQuote } from './tencent.ts'

const LIVE_TTL = 60_000
const CLOSE = 240
/** 断了几分钟就重取分时：全市场行情 60 秒一份，隔一两分钟是正常的。 */
const HOLE = 2
/** 涨幅限制最宽的是北交所 30%；比这还大的不是涨跌幅限制（新股头几天）。 */
const WIDEST = 30.5

export type NearStock = { symbol: AshareSymbol; name: string; quote: TencentQuote }
export type NearSnapshot = { asOf: number; availableAt: number; stocks: readonly NearStock[] }

export const nearLimitSpec = (): DatasetSpec =>
  describeDataset(CN_NEAR_LIMIT, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'tencent',
      official: false,
      note: 'Whole-market quotes plus the intraday minutes of the stocks that came near limit-up (Tencent public web data, not an official API)',
    },
  })

const percentOf = (quote: TencentQuote) =>
  quote.limitUp !== null && quote.prevClose ? (quote.limitUp / quote.prevClose - 1) * 100 : Number.NaN

/** 今天最高价到过涨停价附近的票。 */
export const nearStocks = (stocks: readonly NearStock[]): NearStock[] =>
  stocks.filter(
    ({ quote }) =>
      quote.high !== null &&
      quote.limitUp !== null &&
      percentOf(quote) <= WIDEST &&
      nearGap(quote.high, quote.limitUp) <= NEAR_WINDOW,
  )

type Track = { points: Map<number, NearPrice>; last: number; full: boolean; closed: boolean }

export function createNearLimit(options: {
  tencent: Pick<Tencent, 'days'>
  near: () => Promise<NearSnapshot>
  /** 昨日涨停池：给昨天连着封了几板。 */
  prevLimitUp: (date: string) => Promise<DatasetTable>
  archive: Archive
  now?: () => number
  log?: (message: string, error?: unknown) => void
}) {
  const now = options.now ?? Date.now
  const shared = createTableCache(now)
  let day = ''
  let tracks = new Map<string, Track>()

  async function follow(date: string, { symbol, quote }: NearStock): Promise<Track> {
    const ref = refOf(symbol)
    const stamp = quote.stamp
    const wall = `${stamp.slice(8, 10)}:${stamp.slice(10, 12)}`
    // 收盘后腾讯的行情时刻会走到 15:00 以后，当收盘那一分钟。
    const minute = wall > '15:00' ? CLOSE : (nearMinute(wall) ?? (wall > '11:30' ? CLOSE / 2 : 0))
    let track = tracks.get(ref)
    if (!track || !track.full || minute - track.last > HOLE || (minute === CLOSE && !track.closed)) {
      const fetched = await options.tencent.days(symbol)
      const points = new Map<number, NearPrice>()
      for (const { clock, price, cumAmount } of fetched.days.find((item) => item.date === date)?.points ?? []) {
        const at = nearMinute(clock)
        if (at !== null) points.set(at, { minute: at, price, amount: cumAmount })
      }
      track = { points, last: 0, full: true, closed: minute === CLOSE }
      tracks.set(ref, track)
    }
    if (!track.closed || !track.points.has(CLOSE))
      track.points.set(minute, { minute, price: quote.last, amount: quote.quoteVolume })
    track.last = minute
    return track
  }

  async function load(date: string): Promise<DatasetTable> {
    const snapshot = await options.near()
    const latest = beijingDate(snapshot.asOf)
    if (latest < date) throw new PoolUnavailableError('not_ready', `${date} 的行情还没更新，最新的是 ${latest}`)
    if (latest > date)
      throw new PoolUnavailableError('not_ready', `${date} 没有存过：这一格只在当天收盘后存档，补不回往日的`)
    if (day !== date) {
      day = date
      tracks = new Map()
    }
    // 昨天几板只是一个标签，取不到不连累整张表：整列空着。
    const streaks = await options.prevLimitUp(date).then(
      (table) => new Map(table.rows.map((row) => [row.symbol, row.prevStreak])),
      (error: unknown) => {
        options.log?.('快要封板的票：昨日涨停池没取到，不写昨天几板', error)
        return null
      },
    )
    const rows: DatasetRow[] = []
    let failure: unknown
    // 停牌、还没更新的票留着上一个交易日的数，不算今天的。
    const stamped = date.replaceAll('-', '')
    for (const stock of nearStocks(snapshot.stocks).filter(({ quote }) => quote.stamp.startsWith(stamped))) {
      const { symbol, name, quote } = stock
      const limit = quote.limitUp!
      let track: Track
      try {
        track = await follow(date, stock)
      } catch (error) {
        // 一只的分时没取到：这一轮不列它，下一轮再取；不画一条只有一个点的路。
        failure = error
        options.log?.(`快要封板的票：${refOf(symbol)} 的分时没取到`, error)
        continue
      }
      rows.push({
        symbol: refOf(symbol),
        name,
        gap: nearGap(quote.last, limit),
        last: quote.last,
        limitPrice: limit,
        limitPercent: Math.round(percentOf(quote)),
        volumeRatio: quote.volumeRatio,
        amount: quote.quoteVolume,
        prevStreak: streaks === null ? null : (streaks.get(refOf(symbol)) ?? 0),
        trail: JSON.stringify(
          nearTrail(
            [...track.points.values()].sort((a, b) => a.minute - b.minute),
            limit,
          ),
        ),
      })
    }
    if (rows.length === 0 && failure !== undefined) throw failure
    rows.sort((a, b) => Number(a.gap) - Number(b.gap))
    return {
      dataset: CN_NEAR_LIMIT.id,
      asOf: snapshot.asOf,
      availableAt: now(),
      source: { provider: 'tencent', fallback: false },
      rows,
    }
  }

  return {
    query(requested: string | undefined): Promise<DatasetTable> {
      const date = tradeDate(requested, now())
      return shared(date, LIVE_TTL, () => options.archive.through(CN_NEAR_LIMIT.id, date, () => load(date)))
    },
  }
}
