// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 列表告警的判定（接线）：盯着有生效告警的列表里的所有品种，行情推来就用 listAlertHits 判，响了的经 controller.recordListAlert 记进去。
// 判定的规则（每个品种每个交易日一次、全部列表都盯不只当前这张）照 OpenTrader 的 window/right-rail/watchlist/list-alerts.ts（MIT，eee20f8，2026-11-11 读）；
// 接线仿 alert-monitor.ts：行情按数据源分组订阅，品种集变了才重订；开几个标签页只有一个在判断（main.tsx 的 Web Locks）。
// 「日」取本机日历的一天（OpenTrader 用品种所在交易所的日历；我们的品种表还没有统一的交易日历，待核对）。
import type { AlertTrigger } from '@katanaview/alerts'
import type { Quote24h } from '@katanaview/market'
import { openSourceIds } from '../connections/connection'
import { liveSourceFor } from '../connections/sources'
import { listAlertHits, type ListAlertQuote } from '../panels/kit/list-alert'
import { watchlistSymbols } from '../panels/kit/watchlists'
import type { ConsoleController } from './store'

const pad = (value: number) => String(value).padStart(2, '0')
export const localDay = (at: number): string => {
  const date = new Date(at)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

type Subscription = { key: string; stop: () => void }

export function startListAlertMonitor(
  controller: Pick<ConsoleController, 'store' | 'recordListAlert'>,
  {
    now = () => Date.now(),
    onFire = () => {},
  }: { now?: () => number; onFire?: (fired: readonly AlertTrigger[]) => void } = {},
): () => void {
  const quotes = new Map<string, ListAlertQuote>()
  const subscriptions = new Map<string, Subscription>()

  const check = () => {
    const at = now()
    const day = localDay(at)
    for (const list of controller.store.state.prefs.watchlists) {
      const hits = listAlertHits(list, quotes, () => day)
      if (hits.length === 0) continue
      const fired = controller.recordListAlert(list.id, hits, day, at)
      if (fired.length) onFire(fired)
    }
  }

  /** 有生效告警的列表里的品种，按数据源分组订阅；品种集没变的不动。 */
  const sync = () => {
    const prefs = controller.store.state.prefs
    const connections = openSourceIds(prefs.connections)
    const wanted = new Map<string, { source: NonNullable<ReturnType<typeof liveSourceFor>>; refs: Set<string> }>()
    for (const list of prefs.watchlists) {
      if (!list.alert || list.alert.paused) continue
      for (const ref of watchlistSymbols(list)) {
        const source = liveSourceFor(ref, connections)
        if (!source) continue
        const group = wanted.get(source.id) ?? { source, refs: new Set<string>() }
        group.refs.add(ref)
        wanted.set(source.id, group)
      }
    }
    for (const [id, subscription] of subscriptions) {
      if (wanted.has(id)) continue
      subscription.stop()
      subscriptions.delete(id)
    }
    for (const [id, { source, refs }] of wanted) {
      const key = [...refs].sort().join(',')
      if (subscriptions.get(id)?.key === key) continue
      subscriptions.get(id)?.stop()
      let stop = () => {}
      try {
        stop = source.subscribeQuotes([...refs], (incoming: ReadonlyMap<string, Quote24h>) => {
          for (const [ref, quote] of incoming) quotes.set(ref, { change: quote.changePercent, last: quote.last })
          check()
        })
      } catch {
        // 数据源认不得这些品种：不盯，别的列表照常。
      }
      subscriptions.set(id, { key, stop })
    }
  }

  sync()
  const subscription = controller.store.subscribe(sync)
  return () => {
    subscription.unsubscribe()
    for (const item of subscriptions.values()) item.stop()
    subscriptions.clear()
  }
}
