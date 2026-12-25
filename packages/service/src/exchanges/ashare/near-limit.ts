// SPDX-License-Identifier: AGPL-3.0-only
// 快要封板的票（cn.nearLimit，#2453 第 2 块「冲板监控」）：当天最高价离涨停价到过 NEAR_WINDOW 以内的票，每分钟离涨停还差多少。
// - 挑票：跟 cn.snapshot 同一次全市场行情（datasets.ts，盘中 60 秒一份），不另外扫一遍市场。
// - 过程：一只票第一次进来时取一次腾讯分时（一次给最近 5 个交易日，只用今天），之后每分钟接全市场行情里的那一点；
//   中间断了两分钟以上（没人看、服务刚开）再取一次分时，所以中途打开也有从 09:30 起的全程。全市场一遍要几十秒，
//   常会跳过一分钟：离得近的票隔几分钟重取一次分时补上。收盘后都再取一次，换成定了的分钟价。
//   2026-12-25 实测 105 只，一只一只问（串行、至少隔 150 毫秒）约 20–45 秒。
// - 有几只的分时没取到：表里写缺几只（source.incomplete）；收盘后不全的先存着，到第二天 9 点前接着补。
// - 往日：上游只给最近 5 天的分时，又不给往日的最高价，所以只有存过档的日子有；收盘后定时存一份（daily.ts）。

import { NEAR_WINDOW, nearGap, nearMinute, nearTrail, type NearPrice } from '@katanaview/market/cn-near-limit'
import { CN_NEAR_LIMIT } from '@katanaview/market/wire/cn/near-limit'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { flagsOf, isTradingDay } from '@katanaview/market/rules'
import { settledAt, type Archive } from './archive.ts'
import { beijingDate } from './periods.ts'
import { PoolUnavailableError, tradeDate } from './pools.ts'
import { refOf, type AshareSymbol } from './symbols.ts'
import { createTableCache } from './table-cache.ts'
import { UpstreamError } from '../http.ts'
import type { Tencent, TencentQuote } from './tencent.ts'

const LIVE_TTL = 60_000
const CLOSE = 240
/** 断了几分钟就重取分时：全市场行情取完再等 60 秒，隔一两分钟是正常的（一遍约 48 秒，market-input.ts 的实测）。 */
const HOLE = 2
/** 跳过了一分钟、又离涨停不远的票，最多隔几分钟重取一次分时补上；待定，没有测过（#2453）。 */
const HEAL = 5
const HOUR = 3_600_000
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

/** last 是接到第几分钟，fetched 是上次取分时的那一分钟，holes 是那以后跳过了几分钟，closed 是收盘后取过了。 */
type Track = { points: Map<number, NearPrice>; last: number; fetched: number; holes: boolean; closed: boolean }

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

  /** 一只票从 09:30 起的分钟价；missed 是这一轮该取的分时没取到，还用着原来的。 */
  async function follow(date: string, { symbol, quote }: NearStock): Promise<{ track: Track; missed: unknown }> {
    const ref = refOf(symbol)
    const stamp = quote.stamp
    const wall = `${stamp.slice(8, 10)}:${stamp.slice(10, 12)}`
    // 收盘后腾讯的行情时刻会走到 15:00 以后，当收盘那一分钟。
    const minute = wall > '15:00' ? CLOSE : (nearMinute(wall) ?? (wall > '11:30' ? CLOSE / 2 : 0))
    let track = tracks.get(ref)
    let missed: unknown
    if (track && minute - track.last > 1) track.holes = true
    const close = nearGap(quote.last, quote.limitUp!) <= NEAR_WINDOW
    if (
      !track ||
      minute - track.last > HOLE ||
      (track.holes && close && minute - track.fetched >= HEAL) ||
      (minute === CLOSE && !track.closed)
    ) {
      try {
        const fetched = await options.tencent.days(symbol)
        const today = fetched.days.find((item) => item.date === date)
        // 刚开盘那一两分钟上游可能还没有今天的；再晚还没有就是没取到，不画一条只有一个点的路。
        if (!today?.points.length && minute > 1) throw new UpstreamError(`${ref} 的分时里没有 ${date}`)
        const points = new Map<number, NearPrice>()
        for (const { clock, price, cumAmount } of today?.points ?? []) {
          const at = nearMinute(clock)
          if (at !== null) points.set(at, { minute: at, price, amount: cumAmount })
        }
        track = { points, last: minute, fetched: minute, holes: !today?.points.length, closed: minute === CLOSE }
        tracks.set(ref, track)
      } catch (error) {
        if (!track) throw error
        missed = error
      }
    }
    if (!track.closed || !track.points.has(CLOSE))
      track.points.set(minute, { minute, price: quote.last, amount: quote.quoteVolume })
    // 没取到的不算接上，下一轮照样再取。
    if (missed === undefined) track.last = minute
    return { track, missed }
  }

  async function load(date: string): Promise<DatasetTable> {
    // 上游的最高价和涨停价只有最近一个交易日的；开盘前（约 9 点起）涨停价就换成新一天的了，待核对，先从 9 点起不补。
    const at = now()
    const today = beijingDate(at)
    const gone = () =>
      new PoolUnavailableError('source_unsupported', `${date} 没有存过：这一格只在当天收盘后存档，补不回往日的`)
    if (today > date && isTradingDay(today, 'cn') && (at + 8 * HOUR) % (24 * HOUR) >= 9 * HOUR) throw gone()
    const snapshot = await options.near()
    const latest = beijingDate(snapshot.asOf)
    if (latest < date) throw new PoolUnavailableError('not_ready', `${date} 的行情还没更新，最新的是 ${latest}`)
    if (latest > date) throw gone()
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
    let missing = 0
    // 停牌、还没更新的票留着上一个交易日的数，不算今天的。
    const stamped = date.replaceAll('-', '')
    for (const stock of nearStocks(snapshot.stocks).filter(({ quote }) => quote.stamp.startsWith(stamped))) {
      const { symbol, name, quote } = stock
      const limit = quote.limitUp!
      let track: Track
      try {
        const followed = await follow(date, stock)
        track = followed.track
        if (followed.missed !== undefined) {
          missing++
          options.log?.(`快要封板的票：${refOf(symbol)} 的分时这一轮没取到，先用原来的`, followed.missed)
        }
      } catch (error) {
        // 一只的分时没取到：这一轮不列它，下一轮再取；不画一条只有一个点的路。
        failure = error
        missing++
        options.log?.(`快要封板的票：${refOf(symbol)} 的分时没取到`, error)
        continue
      }
      rows.push({
        symbol: refOf(symbol),
        name,
        gap: nearGap(quote.last, limit),
        last: quote.last,
        high: quote.high,
        limitPrice: limit,
        limitPercent: Math.round(percentOf(quote)),
        volumeRatio: quote.volumeRatio,
        amount: quote.quoteVolume,
        // 涨停池不收 ST：查不到不等于昨天没涨停。
        prevStreak: streaks?.get(refOf(symbol)) ?? (streaks === null || flagsOf(name).length > 0 ? null : 0),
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
      source: {
        provider: 'tencent',
        fallback: false,
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 数据集写明缺什么的一句，跟其他 source.incomplete 一样是原文
        ...(missing > 0 ? { incomplete: `有 ${missing} 只的分时没取到` } : {}),
      },
      rows,
    }
  }

  return {
    query(requested: string | undefined): Promise<DatasetTable> {
      const date = tradeDate(requested, now())
      // 收盘前后分开缓存：收盘存档不能用收盘前那一份。
      if (now() < settledAt(date)) return shared(`${date}/live`, LIVE_TTL, () => load(date))
      return shared(`${date}/closed`, LIVE_TTL, async () => {
        const stored = await options.archive.read(date, CN_NEAR_LIMIT.id)
        if (stored && !stored.source.incomplete) return stored
        let table: DatasetTable
        try {
          table = await load(date)
        } catch (error) {
          if (stored) return stored
          throw error
        }
        // 不全的也先存下（服务随时可能关），带着缺几只的标记；没到第二天 9 点就接着补，补来的不比存着的少才换。
        if (stored && table.source.incomplete && table.rows.length < stored.rows.length) return stored
        await options.archive
          .write(date, CN_NEAR_LIMIT.id, table)
          .catch((error: unknown) => options.log?.(`快要封板的票：${date} 的存档写不进去`, error))
        return table
      })
    },
  }
}
