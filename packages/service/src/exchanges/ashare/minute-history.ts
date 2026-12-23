// SPDX-License-Identifier: AGPL-3.0-only
// A 股分钟线的长历史（#3031，TSP X02）：腾讯只给最近 320 根（tencent.ts 的 MINUTE_MAX），要的超出这个窗口时，窗口之前的向东方财富一段一段往回取。
// 思路参考 TSP 2eb4920 backend/app/services/extend_history.py，2026-12-23 读（shy3130/tick-stock-panel，MIT）：从现有的最早一根往回按段取、
// 拼接、去重；TSP 的分钟线靠 TickFlow 付费 SDK，这里只用免 Key 的公开接口，按本仓库的架构用 TypeScript 重写，不拷代码。
//
// - 腾讯窗口：要最新的（不给区间）且不多于 320 根时照旧只问腾讯；否则取腾讯的整窗（320 根），窗口里的够用（start 落在窗口里、或窗口里已有 limit 根）
//   就不再往回；窗口没满（新上市、历史不到 320 根）说明更早的本来就没有。
// - 东方财富一段：从游标那天往回圈一段日子（beg / end 是日期），lmt 不超过一次的上限 EASTMONEY_MAX；往回翻时多要约一个月（MINUTE_SEGMENT_DAYS），
//   段在内存里留一会儿（MINUTE_MEMO_MS），历史块缓存按天切块一块块问时都从这段里拿。今天的柱不留（盘中还在变）。
// - 到头：一段里在游标之前一根都没有，就当东方财富到头了，记下「这一刻及以前没有」，当天之内再问更早的直接回空、不问上游（东方财富的窗口按天往前滚，
//   换一天作废）。停牌超过一整段（约 20 个交易日）也会被当成到头，同日线「连续几段空的当到头」（bars.ts 的 EMPTY_WINDOWS）的取舍。
// - 东方财富各周期能回溯多深：5 分钟约 31 个交易日（eastmoney.ts 注释里 2026-10-23 的实测：beg=0 回 1488 根，1488 / 48 = 31）；
//   1、15、30、60 分钟没测到（沙箱连不上外网），待核对。到头时界面写明东方财富最早到哪天，不写死天数。

import type { Bar, BarsRequest } from '@katanaview/market/datafeed'
import {
  barsPerDay,
  beijingDay,
  beijingMidnight,
  mergeOpeningAuction,
  type CnMinutePeriod,
} from '@katanaview/market/cn-minute-day'
import { isTradingDay } from '@katanaview/market/rules'
import { EASTMONEY_MAX, type Eastmoney } from './eastmoney.ts'
import type { Period } from './periods.ts'
import type { AshareSymbol } from './symbols.ts'
import { MINUTE_MAX, type Tencent } from './tencent.ts'

const DAY = 86_400_000
const MINUTE = 60_000
/** 一天的交易时段在北京时间的分钟数：09:30 开盘、15:00 收盘（rules-cn.ts 的沪深时段）。 */
const OPEN = 9 * 60 + 30
const CLOSE = 15 * 60

/**
 * 往回翻时向东方财富一段多要几个交易日：20 个（约一个月）。图表往回翻一页是 500 根（图表包 datafeed.ts 的 page），5 分钟约 10.4 个交易日；
 * 历史块缓存又按天切块、一块问一次（history-cache.ts），一段多拿到约一个月，后面几页、几十块都从这段里取，不再一天问一次上游。
 * 1 分钟 20 天是 4800 根，不超过一次的上限 EASTMONEY_MAX；60 分钟 20 天只有 80 根，要的更多时按要的根数取。
 */
export const MINUTE_SEGMENT_DAYS = 20
/**
 * 取回来的一段在内存里留多久：10 分钟。只为一次翻页里按天切的几十块共用同一段（过去的分钟柱不会再变），翻完几页够用；
 * 留得更久的由历史块缓存（完整的交易日块）接手。
 */
const MINUTE_MEMO_MS = 10 * 60_000
/** 留几份（品种 × 周期）：同时开着的分钟图一般不超过十几张，64 份够用；多了丢最久没用的。 */
const MINUTE_MEMO_MAX = 64
/** 腾讯 320 根的窗口在往回翻时共用多久：60 秒。窗口只拿来定「哪些在窗口里」；要最新的请求（不给区间）每次现取，最新几根以实时轮询为准。 */
const TENCENT_MEMO_MS = 60_000
/** 一段往回圈的自然日：交易日按自然日的 5/8 算（同 bars.ts 的 calendarDays），再多留 10 天给长假。 */
const HOLIDAY_PAD_DAYS = 10

type MinutePeriod = Extract<Period, { kind: 'minute' }>

/**
 * 腾讯窗口之前的那段向东方财富没取到（超时、被拒……）：跟「到头」（回空）不同，这次没取到，过一会儿再往回翻还能取。
 * 不是 UpstreamError：bars.ts 只在主源失败（UpstreamError）时换备源，这里腾讯好好的，不该再去问一遍东方财富。
 * 消息只写上游的原因，「更早的这次没取到」由图表的状态牌写（文案进 lingui）。
 */
export class OlderHistoryError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause })
    this.name = 'OlderHistoryError'
  }
}

/** [lo, hi] 里上游的柱都在 bars 里（升序）；at 是取回来的时刻。 */
type Segment = { lo: number; hi: number; bars: Bar[]; at: number }
type Entry = {
  segment?: Segment
  /** 东方财富在 below 这一刻及以前没有柱；day 是发现那天（北京），换一天作废。 */
  floor?: { below: number; day: string }
  tencent?: { bars: Bar[]; full: boolean; at: number }
}

export type MinuteHistory = {
  /** 分钟线：primary 是先问谁（沪深腾讯、北交所与腾讯失败后的东方财富）。回的柱升序、按时间去重，由调用方再按 [start, end] 与 limit 截。 */
  get(
    symbol: AshareSymbol,
    period: MinutePeriod,
    request: BarsRequest,
    primary: 'tencent' | 'eastmoney',
  ): Promise<Bar[]>
}

const ymd = (date: string) => date.replaceAll('-', '')
const shiftDay = (date: string, days: number) => beijingDay(beijingMidnight(date) + days * DAY + 12 * 3_600_000)

/** [start, end]（毫秒）里有没有交易时段：周末、长假的一段不用问上游。没给两头的算有。 */
export function touchesSession(request: Pick<BarsRequest, 'start' | 'end'>): boolean {
  const { start, end } = request
  if (start === undefined || end === undefined) return true
  for (let day = beijingDay(start); beijingMidnight(day) <= end; day = shiftDay(day, 1)) {
    const midnight = beijingMidnight(day)
    if (isTradingDay(day, 'cn') && midnight + OPEN * MINUTE <= end && midnight + CLOSE * MINUTE > start) return true
  }
  return false
}

const byTime = (bars: readonly Bar[]): Bar[] => {
  const map = new Map<number, Bar>()
  for (const bar of bars) map.set(bar.time, bar)
  return [...map.values()].sort((a, b) => a.time - b.time)
}

export function createMinuteHistory(options: {
  tencent: Tencent
  eastmoney: Eastmoney
  now: () => number
}): MinuteHistory {
  const { tencent, eastmoney, now } = options
  const entries = new Map<string, Entry>()

  /** 这只、这个周期的记忆（LRU：用到就挪到最后）。 */
  function entryOf(symbol: AshareSymbol, minutes: number): Entry {
    const key = `${symbol.venue}:${symbol.code}:${minutes}`
    const found = entries.get(key) ?? {}
    entries.delete(key)
    entries.set(key, found)
    for (const old of entries.keys()) {
      if (entries.size <= MINUTE_MEMO_MAX) break
      entries.delete(old)
    }
    return found
  }

  /** 腾讯的整窗（最近 320 根，开盘竞价并进第一根）；full 是窗口满了（更早的可能还有）。latest 时现取，否则 60 秒内共用。 */
  async function tencentWindow(
    symbol: AshareSymbol,
    period: MinutePeriod,
    entry: Entry,
    fresh: boolean,
    signal?: AbortSignal,
  ) {
    const cached = entry.tencent
    if (!fresh && cached && now() - cached.at < TENCENT_MEMO_MS) return cached
    const raw = await tencent.minutes(symbol, period.minutes, MINUTE_MAX, signal)
    entry.tencent = { bars: mergeOpeningAuction(byTime(raw)), full: raw.length >= MINUTE_MAX, at: now() }
    return entry.tencent
  }

  /** 把新取的一段并进记忆：和记着的那段挨着或重叠就拼起来，否则换掉。 */
  function remember(entry: Entry, lo: number, hi: number, bars: readonly Bar[]) {
    if (hi < lo) return
    const old = entry.segment
    const live = old && now() - old.at < MINUTE_MEMO_MS ? old : undefined
    entry.segment =
      live && hi >= live.lo - 1 && lo <= live.hi + 1
        ? {
            lo: Math.min(lo, live.lo),
            hi: Math.max(hi, live.hi),
            bars: byTime([...live.bars, ...bars]),
            at: now(),
          }
        : { lo, hi, bars: [...bars], at: now() }
  }

  /**
   * 东方财富：从 end（不给就是现在）往回，一段一段取到够 limit 根、过了 start，或者到头。latest（不给区间）时只按要的根数取，不多要
   * （北交所的实时轮询每 10 秒要最近两根，不能每次拉一个月）。
   */
  async function eastmoneyBack(
    symbol: AshareSymbol,
    period: MinutePeriod,
    entry: Entry,
    range: { start?: number; end?: number; limit: number; latest: boolean },
    signal?: AbortSignal,
  ): Promise<Bar[]> {
    const minutes = period.minutes as CnMinutePeriod
    const perDay = barsPerDay(minutes)
    const today = beijingDay(now())
    const todayStart = beijingMidnight(today)
    const { start, limit } = range
    const parts: Bar[][] = []
    let count = 0
    let cursor = Math.min(range.end ?? Infinity, now())
    while (count < limit && (start === undefined || cursor >= start)) {
      const floor = entry.floor?.day === today ? entry.floor.below : undefined
      if (floor !== undefined && cursor <= floor) break
      const segment = entry.segment && now() - entry.segment.at < MINUTE_MEMO_MS ? entry.segment : undefined
      if (segment && cursor >= segment.lo && cursor <= segment.hi) {
        const from = Math.max(segment.lo, start ?? -Infinity)
        const part = segment.bars.filter((bar) => bar.time >= from && bar.time <= cursor)
        parts.unshift(part)
        count += part.length
        cursor = segment.lo - 1
        continue
      }
      const endDate = beijingDay(cursor)
      const want = limit - count
      const lmt = range.latest
        ? Math.min(EASTMONEY_MAX, want)
        : Math.min(EASTMONEY_MAX, Math.max(want + perDay, perDay * MINUTE_SEGMENT_DAYS))
      const begDate = shiftDay(endDate, -(Math.ceil(Math.ceil(lmt / perDay) * 1.6) + HOLIDAY_PAD_DAYS))
      const raw = byTime(await eastmoney.klines(symbol, period, ymd(begDate), ymd(endDate), lmt, signal))
      const bars = mergeOpeningAuction(raw)
      // 回满了 lmt 根：这段只到第一根；没回满：beg 那天起的都在这里了。
      const lo = raw.length >= lmt ? bars[0].time : beijingMidnight(begDate)
      const hi = beijingMidnight(endDate) + DAY - 1
      remember(
        entry,
        lo,
        Math.min(hi, todayStart - 1),
        bars.filter((bar) => bar.time < todayStart),
      )
      const before = bars.filter((bar) => bar.time <= cursor)
      if (before.length === 0) {
        // 游标之前这一整段一根都没有：东方财富到头了（或停牌超过一整段），当天之内不再往更早问。
        // 记着的那段和游标挨着时，那段第一根之前也是空的（没回满的段里 beg 起的都给了）：到头记到那段第一根之前。
        const known = entry.segment && entry.segment.lo <= cursor + 1 ? entry.segment.bars[0]?.time : undefined
        entry.floor = { below: Math.max(cursor, known === undefined ? -Infinity : known - 1), day: today }
        break
      }
      const part = start === undefined ? before : before.filter((bar) => bar.time >= start)
      parts.unshift(part)
      count += part.length
      cursor = lo - 1
    }
    return byTime(parts.flat())
  }

  return {
    async get(symbol, period, request, primary) {
      const latest = request.start === undefined && request.end === undefined
      const entry = entryOf(symbol, period.minutes)
      if (primary === 'eastmoney')
        return eastmoneyBack(
          symbol,
          period,
          entry,
          { start: request.start, end: request.end, limit: request.limit, latest },
          request.signal,
        )
      if (latest && request.limit <= MINUTE_MAX)
        return mergeOpeningAuction(byTime(await tencent.minutes(symbol, period.minutes, request.limit, request.signal)))
      const window = await tencentWindow(symbol, period, entry, latest, request.signal)
      const first = window.bars[0]?.time
      // 窗口没满：这只票的分钟线本来就不到 320 根，更早的没有。
      if (!window.full || first === undefined) return window.bars
      const inside = window.bars.filter(
        (bar) =>
          (request.start === undefined || bar.time >= request.start) &&
          (request.end === undefined || bar.time <= request.end),
      ).length
      const enough = request.start !== undefined ? request.start >= first : inside >= request.limit
      if (enough) return window.bars
      let older: Bar[]
      try {
        older = await eastmoneyBack(
          symbol,
          period,
          entry,
          {
            start: request.start,
            end: Math.min(request.end ?? Infinity, first - 1),
            limit: request.limit - inside,
            latest: false,
          },
          request.signal,
        )
      } catch (error) {
        // 腾讯的窗口取到了，只是往回扩历史没成（PR #3032 上 Codex 的 P1）：不把腾讯的柱一起丢掉，也不让 bars.ts 当成腾讯失败去问备源。
        // 窗口里有要的柱就照给（更早的那段，图表往回翻时会再问，到时候报原因）；要的整段都在窗口之前，报「更早的这次没取到」，不记到头。
        if (request.signal?.aborted) throw error
        if (inside > 0) return window.bars
        throw new OlderHistoryError(error)
      }
      return byTime([...older, ...window.bars])
    },
  }
}

/**
 * 分钟线的请求给了 end、没给 start 时补一个起点，让历史块缓存按天读已存的、不必整个透传给上游（history-cache.ts：没给 start 时往回只找 16 块，
 * 凑不够 limit 就整个透传，15、30、60 分钟一页 500 根总凑不够，离线时就翻不回去）。起点按 limit 根估：交易日按自然日的 5/8 算再多留 10 天长假，
 * 同东方财富一段的估法。回的可能比 limit 少（中间有长停牌），图表只在一根都没有时才当到头。
 */
export function minuteLookbackStart(period: MinutePeriod, end: number, limit: number): number {
  const days = Math.ceil(Math.ceil((limit * period.minutes) / 240) * 1.6) + HOLIDAY_PAD_DAYS
  return end - days * DAY
}
