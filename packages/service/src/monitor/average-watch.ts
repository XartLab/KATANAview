// SPDX-License-Identifier: AGPL-3.0-only
// 分时均价类告警的取数：每走完一分钟向数据源要当天的一分钟 K，算出穿越交给判定（纯函数在 @katanaview/alerts 的 average.ts）。
// 用分钟 K 不用逐笔：A 股公开源没有逐笔；分时图上的均价线也是从分钟 K 算的，两边对得上；开盘后才建的告警、服务重启都能补齐当天。
// 第一次要当天全部，之后从最后一根要起（漏掉的几分钟一起补上）。有交易时段的场所，时段外不问。

import { averageCrosses, type AverageCross, type MinuteBar } from '@katanaview/alerts'
import { venueById } from '@katanaview/market/catalog'
import { isTradingDay, localClock, type TradingRules } from '@katanaview/market/rules'
import type { ServedFeed } from '@katanaview/market/wire/source'

const MINUTE = 60_000
const DAY = 86_400_000
/** 一分钟过完再等多久才取。依据：沪深 Level-1 快照 3 秒一拍，最后一拍加上游把它并进分钟 K 的时间；取早了也只是晚一分钟补正。 */
const SETTLE = 5_000

/** 这一分钟在不在交易（连续竞价或收盘集合竞价）；没有交易时段的场所（加密货币）一直在。 */
export function tradingMinute(rules: TradingRules | null | undefined, time: number): boolean {
  if (!rules) return true
  const { date, clock } = localClock(time, rules.timeZone)
  return (
    isTradingDay(date, rules.calendar) &&
    rules.sessions.some(
      ({ phase, from, to }) => (phase === 'continuous' || phase === 'close_auction') && clock >= from && clock < to,
    )
  )
}

type State = {
  source: string
  day: number
  bars: Map<number, MinuteBar>
  /** 已经问过的那一分钟（开盘时刻）。 */
  asked: number
  loaded: boolean
  /** 判完了的最后一分钟（开盘时刻）：到这里为止的穿越都已经交出去。 */
  judged: number
  failed: boolean
  running: Promise<void> | null
  abort: AbortController
}

export type AverageFeed = { source: string; feed: Pick<ServedFeed, 'getBars'> }

export function createAverageWatch(options: {
  now: () => number
  feedOf: (symbol: string) => AverageFeed | null
  onCrosses: (symbol: string, crosses: readonly AverageCross[]) => void
  log: (message: string, error?: unknown) => void
}) {
  const states = new Map<string, State>()

  const drop = (symbol: string) => {
    states.get(symbol)?.abort.abort()
    states.delete(symbol)
  }

  const load = async (symbol: string, state: State, feed: AverageFeed['feed'], minute: number) => {
    const from = state.bars.size > 0 ? Math.max(...state.bars.keys()) : state.day * DAY
    try {
      const bars = await feed.getBars({
        symbol,
        interval: 'M1',
        start: from,
        end: minute,
        limit: DAY / MINUTE,
        signal: state.abort.signal,
      })
      if (state.abort.signal.aborted) return
      for (const { time, high, low, close, volume } of bars) state.bars.set(time, { time, high, low, close, volume })
      state.loaded = true
      state.failed = false
      // 要的那一分钟没有柱：没有成交，或者数据源还没并好。前一分钟算判完，这一分钟等下一次问。
      state.judged = state.bars.has(minute) ? minute : minute - MINUTE
      options.onCrosses(symbol, averageCrosses([...state.bars.values()].sort((a, b) => a.time - b.time)))
    } catch (error) {
      if (state.abort.signal.aborted) return
      state.failed = true
      options.log(`price alert: no minute bars for ${symbol}`, error)
    }
  }

  return {
    /** 每秒调一次：symbols 是现在要盯的品种。 */
    tick(symbols: ReadonlySet<string>) {
      for (const symbol of states.keys()) if (!symbols.has(symbol)) drop(symbol)
      const minute = Math.floor((options.now() - SETTLE) / MINUTE) * MINUTE - MINUTE
      const day = Math.floor(minute / DAY)
      for (const symbol of symbols) {
        const found = options.feedOf(symbol)
        let state = states.get(symbol)
        if (state && (state.source !== found?.source || state.day !== day)) {
          drop(symbol)
          state = undefined
        }
        if (!found) continue
        if (!state) {
          state = {
            source: found.source,
            day,
            bars: new Map(),
            asked: Number.NaN,
            loaded: false,
            judged: -Infinity,
            failed: false,
            running: null,
            abort: new AbortController(),
          }
          states.set(symbol, state)
        }
        if (state.running || state.asked === minute) continue
        const rules = venueById(symbol.slice(symbol.lastIndexOf('.') + 1).toUpperCase())?.rules
        // 收市（午休）后多问一次：最后一分钟的柱可能晚几秒才定下来。
        const trading = tradingMinute(rules, minute) || tradingMinute(rules, minute - MINUTE)
        if (state.loaded && !state.failed && !trading) {
          state.judged = minute
          continue
        }
        state.asked = minute
        const current = state
        current.running = load(symbol, current, found.feed, minute).finally(() => {
          current.running = null
        })
      }
    },
    /** 在 time 之前走完的分钟是不是都判过了。 */
    judgedBefore: (symbol: string, time: number) =>
      (states.get(symbol)?.judged ?? -Infinity) >= (Math.ceil(time / MINUTE) - 2) * MINUTE,
    /** 最近一次没取到分钟 K：现在判断不了。 */
    failed: (symbol: string) => states.get(symbol)?.failed === true,
    /** 等在飞的取数完（测试用）。 */
    async settled() {
      await Promise.all([...states.values()].flatMap((state) => state.running ?? []))
    },
    close() {
      for (const symbol of states.keys()) drop(symbol)
    },
  }
}
