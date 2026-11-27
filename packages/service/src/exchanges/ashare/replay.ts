// SPDX-License-Identifier: AGPL-3.0-only
// A 股回放的 K 线截取（#2396，决策记录 0031 的回放框架：交易所的历史经本机服务按回放时钟放出来）：
// 币安、OKX 的回放（market 包 history-replay.ts）按「日 → 时 → 分 → 秒」一层层往下合正在走的那一根，A 股套不上：
//   - 一天只开 09:30–11:30、13:00–15:00，日柱 15:00 就收了，不是 UTC 的一天走满；
//   - 60 分钟柱从 09:30 起（09:30–10:30、10:30–11:30、13:00–14:00、14:00–15:00），不按整点；
//   - 公开分钟线有限：1 分钟只有最近约 320 根，5 分钟约 1600 分钟（约 6.7 个交易日），15 分钟约 20 个交易日，30 分钟约 40 个，60 分钟约 80 个
//     （腾讯接口，见 tencent.ts 与 bars.ts 文件头；本地通达信有 1、5 分钟的全历史，docs/user/tdx-local.md）。
// 这里的做法：只给已经收盘的柱；回放时刻正在走的那一根由「这一天已经收盘的更细的柱」合出来（1 分钟优先，取不到再用 5、15、30、60 分钟，
// 要从开盘那一根起一根不缺）；取不到就不给这一根，走完收盘才出现（周、月柱缺当天时只含已收盘的日柱，不含未来）。没有逐笔，所以按柱走。
// 柱的时间是开盘时间（periods.ts）：日柱是交易日的 UTC 0 点，分钟柱是北京时间的开盘时刻（UTC+8，没有夏令时）。

import type { Bar, BarsRequest } from '@katanaview/market/datafeed'
import { isTradingDay } from '@katanaview/market/rules'
import { combineBars } from '@katanaview/market/resample'
import type { ServedFeed } from '@katanaview/market/wire/source'
import { isoDate } from './periods.ts'

const MINUTE = 60_000
const HOUR = 3_600_000
const DAY = 86_400_000
/** 09:30 北京 = 01:30 UTC：当天第一根分钟柱的开盘时间离 UTC 0 点这么远。 */
const SESSION_OPEN = 1.5 * HOUR
/** 15:00 北京 = 07:00 UTC：日柱的收盘。 */
const SESSION_CLOSE = 7 * HOUR
/** 每一天分钟线最多要多少根：1 分钟一天 240 根。 */
const DAY_LIMIT = 300
/** 取过的某一天的分钟线最多留几份（每份最多 240 根）。待定：起步值，没有实测，测量票 #2406。 */
const MEMO_SIZE = 64
/** 回放追到「今天」时，今天的分钟线多久重取一次：回放时钟每 100 毫秒走一下，不能每下都问上游；今天的盘中这点过时是实时数据的常态。待定：起步值，没有实测，测量票 #2406。 */
const TODAY_TTL_MS = 10_000

/** 分钟周期（interval id → 分钟数），从细到粗：合成正在走的那一根时按这个顺序找取得到的。 */
const MINUTE_FRAMES: readonly (readonly [string, number])[] = [
  ['M1', 1],
  ['M5', 5],
  ['M15', 15],
  ['M30', 30],
  ['H1', 60],
]
const minutesOf = (interval: string) => MINUTE_FRAMES.find(([id]) => id === interval)?.[1] ?? null
const dayStartOf = (time: number) => Math.floor(time / DAY) * DAY

/** 这根柱什么时候收盘（不含）：日柱 15:00，周柱到周五 15:00，月柱到下个月 1 号，分钟柱开盘加周期。不认得的周期是 null。 */
export function barEnd(interval: string, time: number): number | null {
  const minutes = minutesOf(interval)
  if (minutes !== null) return time + minutes * MINUTE
  if (interval === 'D') return time + SESSION_CLOSE
  if (interval === 'W') return time + 4 * DAY + SESSION_CLOSE
  if (interval === 'MN') {
    const date = new Date(time)
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)
  }
  return null
}

export type AshareReplayOptions = {
  /** 墙钟（测试注入）：判断「今天」的分钟线要不要重取。 */
  wall?: () => number
}

/** 给 withHistoryReplay 的 bars 选项用：把 K 线截在回放时刻。 */
export function ashareReplayBars(options: AshareReplayOptions = {}) {
  const wall = options.wall ?? (() => Date.now())
  // 某一天某个分钟周期的全部柱：过去的天不会变，永远留着（最多 MEMO_SIZE 份）；墙钟的今天只留 TODAY_TTL_MS。
  // 取数不带调用方的 signal（共用的请求不能被某一个调用方取消），失败不留。
  const memo = new Map<string, { at: number; bars: Promise<Bar[]> }>()
  function dayBars(feed: ServedFeed, symbol: string, interval: string, dayStart: number): Promise<Bar[]> {
    const key = `${symbol}|${interval}|${dayStart}`
    const now = wall()
    const today = dayStartOf(now) <= dayStart
    const hit = memo.get(key)
    if (hit && (!today || now - hit.at < TODAY_TTL_MS)) return hit.bars
    const bars = feed
      .getBars({
        symbol,
        interval,
        start: dayStart,
        end: dayStart + DAY - 1,
        limit: DAY_LIMIT,
        signal: new AbortController().signal,
      })
      .catch((error: unknown) => {
        memo.delete(key)
        throw error
      })
    memo.delete(key)
    memo.set(key, { at: now, bars })
    while (memo.size > MEMO_SIZE) memo.delete(memo.keys().next().value!)
    return bars
  }

  /**
   * 从 from（一根分钟柱的开盘时间）到 at 为止已经收盘的分钟柱：从最细的周期起找第一个从 from 那一根起一根不缺的；都取不到是 null。
   * finerThan 限定只用比它细的周期（合 5 分钟柱不用 15 分钟的）。
   */
  async function intraday(
    feed: ServedFeed,
    symbol: string,
    from: number,
    at: number,
    finerThan: number,
  ): Promise<Bar[] | null> {
    const dayStart = dayStartOf(from)
    for (const [id, minutes] of MINUTE_FRAMES) {
      if (minutes >= finerThan) break
      const bars = (await dayBars(feed, symbol, id, dayStart)).filter(
        (bar) => bar.time >= from && bar.time + minutes * MINUTE <= at,
      )
      if (bars.length > 0 && bars[0].time === from) return bars
    }
    return null
  }

  /** 正在走的那一根（开盘 forming.time、还没收盘）到 at 为止的样子；合不出来是 null。 */
  async function partial(feed: ServedFeed, request: BarsRequest, forming: Bar, at: number): Promise<Bar | null> {
    const { symbol, interval, signal } = request
    const minutes = minutesOf(interval)
    if (minutes !== null) {
      const parts = await intraday(feed, symbol, forming.time, at, minutes)
      return parts ? combineBars(forming.time, parts) : null
    }
    const today = dayStartOf(at)
    // 今天的日柱还没收盘：用今天已收盘的分钟柱合；收盘了（at 过了 15:00）日柱本身就是已收盘的，在下面的 closed 里
    const todayParts =
      today >= dayStartOf(forming.time) && at < today + SESSION_CLOSE && isTradingDay(isoDate(today), 'cn')
        ? await intraday(feed, symbol, today + SESSION_OPEN, at, Infinity)
        : null
    if (interval === 'D') return todayParts ? combineBars(forming.time, todayParts) : null
    // 周、月柱：这一周 / 这个月里已经收盘的日柱，加上今天的分钟柱
    const days = (
      await feed.getBars({ symbol, interval: 'D', start: forming.time, end: at, limit: 40, signal })
    ).filter((bar) => bar.time >= forming.time && bar.time + SESSION_CLOSE <= at)
    const parts = [...days, ...(todayParts ?? [])]
    return parts.length > 0 ? combineBars(forming.time, parts) : null
  }

  return async ({ feed, request, at }: { feed: ServedFeed; request: BarsRequest; at: number }): Promise<Bar[]> => {
    if (barEnd(request.interval, 0) === null) throw new Error(`A 股公开数据不提供这个周期：${request.interval}`)
    // 多要一根：最新那根可能是正在走的、合不出来要丢掉，不能因此少给调用方一根
    const bars = await feed.getBars({
      ...request,
      end: Math.min(request.end ?? at, at),
      ...(request.limit === undefined ? {} : { limit: request.limit + 1 }),
    })
    request.signal.throwIfAborted()
    const closed: Bar[] = []
    let forming: Bar | null = null
    for (const bar of bars) {
      const end = barEnd(request.interval, bar.time)!
      if (end <= at) closed.push(bar)
      else if (bar.time <= at) forming = bar
    }
    if (forming) {
      const built = await partial(feed, request, forming, at)
      request.signal.throwIfAborted()
      if (built) closed.push(built)
    }
    return request.limit === undefined ? closed : closed.slice(-request.limit)
  }
}
