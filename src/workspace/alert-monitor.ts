// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../connections/connection'
import { createWatch, dueAlerts, findTriggers, type AlertTrigger, type Tick, type Watch } from '@katanaview/alerts'
import { serviceSources } from '../connections/service-sources'
import { liveSourceFor } from '../connections/sources'
import type { ConsoleController } from './store'

// 价格告警的判定（现在仍在前端、页面开着时判断，ATAS 也是关了就不触发；决策记录 0041 修订了 #40 决定 1，判定将来搬进本机服务，
// 判定的纯核心已在两边共用的 @katanaview/alerts）：盯着生效告警的品种，
// 数据源有逐笔就按逐笔（每一笔都看，影线也不漏，跟 TradingView 的价格告警按每个 tick 判断一样），没有就按 24 小时行情的推送。
// 逐笔带上成交量（分时均价类告警靠它算均价，#2719），行情推送里的交易所昨收记进 watch（日涨跌幅类告警用）。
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

type Subscription = { source: string; stop: () => void; watch: Watch }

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
        watches.delete(symbol)
      }
    }
    for (const symbol of symbols) {
      if (watches.has(symbol)) continue
      const source = liveSourceFor(symbol, connections)
      if (!source) continue
      const watch: Subscription = { source: source.id, stop: () => {}, watch: createWatch() }
      watches.set(symbol, watch)
      const feed = source.feed()
      try {
        // 交易所口径的昨收（日涨跌幅类告警用，#2719）从行情推送里拿：有逐笔的品种另订一份行情，只为昨收。
        const notePrevClose = (quote: { prevClose?: number } | undefined) => {
          if (quote?.prevClose !== undefined) watch.watch.prevClose = quote.prevClose
        }
        if (feed.subscribeTrades) {
          const stopTrades = feed.subscribeTrades({ symbol }, (trades) =>
            take(
              symbol,
              watch.watch,
              trades.map((trade) => ({ time: trade.time, price: trade.price, size: trade.amount })),
            ),
          )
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
    for (const watch of watches.values()) watch.stop()
    watches.clear()
  }
}
