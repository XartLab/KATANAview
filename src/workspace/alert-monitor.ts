// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../connections/connection'
import {
  conditionKind,
  createWatch,
  dueAlerts,
  findTriggers,
  rebuildAverage,
  type AlertTrigger,
  type PriceAlert,
  type Tick,
  type Watch,
} from '@katanaview/alerts'
import { averageReadiness } from '../connections/average-readiness'
import { serviceSources } from '../connections/service-sources'
import { liveSourceFor } from '../connections/sources'
import type { ConsoleController } from './store'

// 价格告警的判定（现在仍在前端、页面开着时判断，ATAS 也是关了就不触发；决策记录 0041 修订了 #40 决定 1，判定将来搬进本机服务，
// 判定的纯核心已在两边共用的 @katanaview/alerts）：盯着生效告警的品种，
// 数据源有逐笔就按逐笔（每一笔都看，影线也不漏，跟 TradingView 的价格告警按每个 tick 判断一样），没有就按 24 小时行情的推送。
// 逐笔带上成交量（分时均价类告警靠它算均价，#2719），行情推送里的交易所昨收记进 watch（日涨跌幅类告警用）。
// 分时均价类先用逐笔历史补齐今天开盘以来的成交，补不齐当天不判，判不了的原因写进 connections/average-readiness（#2725 评审）。
// 每秒查一次到期。触发与到期经 controller.recordAlerts 记进个人偏好；弹出提示在外壳（AlertToasts，每个标签页都弹），
// 提示音与系统通知由这里的 onFire 发（带这一下新记的触发记录）：开着几个标签页时只有一个在判断（main.tsx 用 Web Locks 选出来），
// 声音与通知也就只有一遍，那个标签页在后台也发。上涨下跌要的窗口最值跟着盯的品种走，从开始盯起算。数据源认不得的品种（例：代码写错了）那一个不盯，别的照常。

export type MonitorClock = { now(): number; every(ms: number, tick: () => void): () => void }

const realClock: MonitorClock = {
  now: () => Date.now(),
  every: (ms, tick) => {
    const id = setInterval(tick, ms)
    return () => clearInterval(id)
  },
}

/**
 * seed：分时均价要的当天历史补没补（#2725 评审）。recent 是补的期间订阅推来的、开始补那一刻以后的逐笔（补完一起重放）。
 */
type Subscription = {
  source: string
  stop: () => void
  watch: Watch
  trades: boolean
  seed: 'none' | 'pending' | 'done'
  seedFrom: number
  recent: Tick[] | null
  abort: AbortController | null
}

const DAY = 86_400_000
/**
 * 补当天逐笔最多拉多少笔：拉满了就当被截断（更早的没拉到），当天不判。
 * 依据：沿用市场统计面板拉逐笔的上限（src/panels/market-stats 的 TRADES_LIMIT，15 分钟的 BTC 永续几万笔）；拉满即不判，取保守一边。
 */
export const SEED_TRADES_LIMIT = 200_000

const isAverage = (alert: PriceAlert) => alert.status === 'active' && conditionKind(alert.condition) === 'average'

export function startAlertMonitor(
  controller: Pick<ConsoleController, 'store' | 'recordAlerts'>,
  {
    clock = realClock,
    onFire = () => {},
  }: { clock?: MonitorClock; onFire?: (fired: readonly AlertTrigger[]) => void } = {},
): () => void {
  const watches = new Map<string, Subscription>()

  const take = (symbol: string, watch: Watch, ticks: readonly Tick[]) => {
    if (ticks.length === 0) return
    const fired = findTriggers(controller.store.state.prefs.alerts.alerts, symbol, watch, ticks)
    if (fired.length === 0) return
    const seen = new Set(controller.store.state.prefs.alerts.log.map((item) => item.id))
    controller.recordAlerts(fired, [])
    const fresh = controller.store.state.prefs.alerts.log.filter((item) => !seen.has(item.id))
    if (fresh.length) onFire(fresh)
  }

  /** 要盯的品种跟着生效告警、连接与本机服务报的数据源走：新出现的订上，不要了的、数据源换了的退掉。 */
  const sync = () => {
    const { alerts } = controller.store.state.prefs
    const connections = openSourceIds(controller.store.state.prefs.connections)
    const symbols = new Set(alerts.alerts.filter((alert) => alert.status === 'active').map((alert) => alert.symbol))
    for (const [symbol, watch] of watches) {
      if (!symbols.has(symbol) || liveSourceFor(symbol, connections)?.id !== watch.source) {
        watch.stop()
        watch.abort?.abort()
        watches.delete(symbol)
        averageReadiness.set(symbol, null)
      }
    }
    for (const symbol of symbols) {
      if (watches.has(symbol)) continue
      const source = liveSourceFor(symbol, connections)
      if (!source) continue
      const watch: Subscription = {
        source: source.id,
        stop: () => {},
        watch: createWatch(),
        trades: false,
        seed: 'none',
        seedFrom: 0,
        recent: null,
        abort: null,
      }
      watches.set(symbol, watch)
      const feed = source.feed()
      try {
        // 交易所口径的昨收（日涨跌幅类告警用，#2719）从行情推送里拿：有逐笔的品种另订一份行情，只为昨收。
        const notePrevClose = (quote: { prevClose?: number } | undefined) => {
          if (quote?.prevClose !== undefined) watch.watch.prevClose = quote.prevClose
        }
        if (feed.subscribeTrades) {
          watch.trades = true
          const stopTrades = feed.subscribeTrades({ symbol }, (trades) => {
            const ticks = trades.map((trade) => ({ time: trade.time, price: trade.price, size: trade.amount }))
            if (watch.recent) watch.recent.push(...ticks.filter((tick) => tick.time >= watch.seedFrom))
            take(symbol, watch.watch, ticks)
            // 补不全的那天过去了：跨过日界后新的一天是完整的，状态跟着变成能判。
            if (averageReadiness.get(symbol) === 'partial' && watch.watch.average.complete)
              averageReadiness.set(symbol, 'ready')
          })
          const stopQuotes = source.subscribeQuotes([symbol], (quotes) => notePrevClose(quotes.get(symbol)))
          watch.stop = () => {
            stopTrades()
            stopQuotes()
          }
        } else
          watch.stop = source.subscribeQuotes([symbol], (quotes) => {
            const quote = quotes.get(symbol)
            notePrevClose(quote)
            if (quote) take(symbol, watch.watch, [{ time: clock.now(), price: quote.last }])
          })
      } catch {
        // 数据源认不得这个品种：不盯它（watch 留着，免得每次变动都再试一遍），别的告警照常判断。
      }
    }
    for (const [symbol, watch] of watches) {
      if (alerts.alerts.some((alert) => alert.symbol === symbol && isAverage(alert))) seedAverage(symbol, watch)
      else if (watch.seed === 'none') averageReadiness.set(symbol, null)
    }
  }

  /**
   * 分时均价类告警要当日均价（#2725 评审）：订阅只推之后的逐笔，盘中才开始盯就先用数据源的逐笔历史补齐今天开盘以来的成交；
   * 数据源没有逐笔历史、拉满（可能被截断）或拉失败，当天不判（watch 里记着不完整），跨过日界以后从新的一天起判。
   */
  const seedAverage = (symbol: string, watch: Subscription) => {
    if (!watch.trades) return averageReadiness.set(symbol, 'no-trades')
    if (watch.seed !== 'none') return
    const source = liveSourceFor(symbol, openSourceIds(controller.store.state.prefs.connections))
    const feed = source?.feed()
    const now = clock.now()
    const day = Math.floor(now / DAY)
    if (!feed?.getTrades) {
      watch.seed = 'done'
      return averageReadiness.set(symbol, watch.watch.average.complete ? 'ready' : 'partial')
    }
    watch.seed = 'pending'
    watch.seedFrom = now
    watch.recent = []
    watch.abort = new AbortController()
    averageReadiness.set(symbol, 'loading')
    const finish = (history: readonly Tick[], complete: boolean) => {
      if (watches.get(symbol) !== watch) return
      rebuildAverage(watch.watch, day, history, watch.recent ?? [], complete)
      watch.seed = 'done'
      watch.recent = null
      watch.abort = null
      averageReadiness.set(symbol, watch.watch.average.complete ? 'ready' : 'partial')
    }
    feed
      .getTrades({
        symbol,
        start: day * DAY,
        end: now - 1,
        limit: SEED_TRADES_LIMIT,
        signal: watch.abort.signal,
      })
      .then(
        (trades) =>
          finish(
            trades.map((trade) => ({ time: trade.time, price: trade.price, size: trade.amount })),
            trades.length < SEED_TRADES_LIMIT,
          ),
        () => finish([], false),
      )
  }

  sync()
  const subscription = controller.store.subscribe(sync)
  // 服务连上、清单到了以后，经服务的数据源才认得到：之前没盯上的品种这时补订，同一个交易所换成经服务的那份也重订。
  const stopSources = serviceSources.subscribe(sync)
  const stopTimer = clock.every(1000, () => {
    const expired = dueAlerts(controller.store.state.prefs.alerts.alerts, clock.now())
    if (expired.length) controller.recordAlerts([], expired)
  })
  return () => {
    subscription.unsubscribe()
    stopSources()
    stopTimer()
    for (const [symbol, watch] of watches) {
      watch.stop()
      watch.abort?.abort()
      averageReadiness.set(symbol, null)
    }
    watches.clear()
  }
}
