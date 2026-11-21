// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 测试消息的正文这一版只有中文（同 alerts/webhook.ts 的说明） */
// 监控与告警服务（#1991 M1）：把监控（monitor.ts）、告警存档（alerts/store.ts）、通知路由（alerts/router.ts）和服务端的判定装在一起，
// 页面关着照常跑（决策记录 0041：判定在服务里）。判定两种：
// - 价格告警：盯着生效告警的品种，按逐笔判断（没有逐笔就按 24 小时行情的推送），判定的纯核心是 @katanaview/alerts（前端原来用的那一份）；
// - 监控规则：目标组件的读数（窗口内错误数、延迟 p95）到了阈值，按规则的级别出事件；读数掉回去就解除。
// 触发都是事件（带级别），由路由决定进通知中心、推不推手机。只有主范围有这一套（测试车道没有：车道各有手动时钟，用不着）。

import {
  applyAlertAction,
  createWatch,
  dueAlerts,
  findTriggers,
  recordAlerts,
  type AlertAction,
  type AlertBook,
  type AlertResult,
  type AlertTrigger,
  type Tick,
  type Watch,
} from '@katanaview/alerts'
import type { AttentionContext } from '@katanaview/attention'
import type { ServedSource, SourceInfo } from '@katanaview/market/wire'
import { servesBars } from '@katanaview/market/wire'
import { createActivityTracker, type ReportableActivity } from '../attention/context.ts'
import { sessionOfVenues } from '../attention/session.ts'
import { createAttentionStore, type AttentionStore } from '../attention/store.ts'
import type { InboxStore } from '../inbox/store.ts'
import type { SecretVault } from '../secrets/vault.ts'
import type { SourceScope } from '../sources.ts'
import { createRouter, type Delivery, type Router } from '../alerts/router.ts'
import { createAlertStore, type AlertStore, type DestinationView, type HealthRule } from '../alerts/store.ts'
import { noticeText, sendWebhookText, type SendOptions, type SendResult } from '../alerts/webhook.ts'
import type { Silence } from '../alerts/router.ts'
import type { MonitorEvent } from './events.ts'
import { createMonitor, type AccountConnectionInfo, type Monitor, type MonitorSnapshot } from './monitor.ts'

export type MonitorServiceOptions = {
  scope: SourceScope
  inbox: InboxStore
  vault: SecretVault
  /** 存档放在 <dataDir>/alerts.json；不给只在内存。 */
  dataDir?: string
  accounts?: { list(): readonly AccountConnectionInfo[]; watch(listener: () => void): () => void }
  /** 测试里换成假的 fetch、短的超时。 */
  sendOptions?: SendOptions
  /** 定时器（路由合并窗口用）；默认 setTimeout。 */
  after?: (ms: number, run: () => void) => () => void
  groupWaitMs?: number
  escalateAfterMs?: number
  log?: (message: string, error?: unknown) => void
}

export type MonitorView = MonitorSnapshot & {
  alerts: {
    prices: AlertBook
    rules: readonly HealthRule[]
    silences: readonly Silence[]
    destinations: DestinationView[]
    deliveries: Delivery[]
    /** 已升级通知（15 分钟没人确认）的价格告警 id。 */
    escalated: string[]
  }
}

export type MonitorService = {
  view(): MonitorView
  monitor: Monitor
  /** 价格告警的增删改（和前端的 AlertAction 同一份）。 */
  act(action: AlertAction): AlertResult
  /** 注意力路由（决策记录 0057）：前端上报用户状态；状态与决策日志在 <dataDir>/attention/。 */
  attention: { report(activity: ReportableActivity): void; store: AttentionStore }
  /** 确认一条价格告警的触发：解除它的待处理事件，不再升级。找不到是 false。 */
  ack(id: string): boolean
  rules: Pick<AlertStore, 'addRule' | 'removeRule'>
  silences: Pick<AlertStore, 'addSilence' | 'removeSilence'>
  destinations: Pick<AlertStore, 'addDestination' | 'removeDestination' | 'setEnabled'>
  /** 给一个渠道发一条测试消息；找不到渠道是 null。 */
  test(id: string): Promise<SendResult | null>
  /** 等路由里在飞的发送完（测试用）。 */
  settled(): Promise<void>
  close(): void
}

/** 价格告警事件的键：没人确认就按路由的规矩升级；删掉这条告警或清空日志算处理掉。 */
const priceKey = (id: string) => `alert.price:${id}`

const venueOf = (symbol: string) => symbol.slice(symbol.lastIndexOf('.') + 1).toUpperCase()

type Subscription = { source: string; stop: () => void; watch: Watch }

export function createMonitorService(options: MonitorServiceOptions): MonitorService {
  const { scope, inbox } = options
  const clock = scope.clock
  const log = options.log ?? (() => {})
  const store = createAlertStore({
    ...(options.dataDir ? { file: `${options.dataDir}/alerts.json` } : {}),
    vault: options.vault,
    now: clock.now,
    log,
  })
  const monitor = createMonitor({
    clock,
    sources: scope.sources,
    ...(options.accounts ? { accounts: options.accounts } : {}),
    ...(scope.engine ? { engine: scope.engine } : {}),
  })
  const { events } = monitor
  const newId = () => crypto.randomUUID()
  const after =
    options.after ??
    ((ms: number, run: () => void) => {
      const timer = setTimeout(run, ms)
      timer.unref()
      return () => clearTimeout(timer)
    })

  // ---- 注意力路由的情境与敞口（决策记录 0057、#2209）----
  const attention = createAttentionStore({
    ...(options.dataDir ? { dir: `${options.dataDir}/attention` } : {}),
    after,
    log,
  })
  const activity = createActivityTracker(clock.now)
  const context = (): AttentionContext => ({
    // 有 A 股连接时按交易时段，否则一直 intraday（加密货币一直在交易）；两样都连着时按 A 股的，休市就当休市。
    session: sessionOfVenues(
      scope.sources
        .list()
        .filter((info) => info.state === 'ready')
        .flatMap((info) => info.venues),
      clock.now(),
    ),
    activity: activity.current(),
    now: clock.now(),
  })
  // 起步口径，待定（#2209）；按权益比例算等台账接口。instance.* 取 1（instance.state 除外，取 0）；link.down / link.up：有持仓或运行中的实例取 1，否则 0。
  // 实例的 account 是引擎侧的账户号，跟账户连接的 id 还对不上，没法精确到「这条连接下」：引擎与账户连接先按「有任何实例在跑或有持仓」算，
  // 宁可多推（安全类召回优先）；数据源的连接（source:*）不挂在实例名下，取 0。
  const exposure = (event: MonitorEvent): number => {
    // instance.state 记的是用户自己暂停 / 停止实例（跟急停同理，人自己按的），不推手机：取 0。
    if (event.code === 'instance.state') return 0
    if (event.code.startsWith('instance.')) return 1
    if (event.code !== 'link.down' && event.code !== 'link.up') return 0
    if (event.subject.startsWith('source:')) return 0
    return monitor
      .snapshot()
      .instances.some(
        (instance) =>
          instance.state === 'running' || instance.state === 'entries_stopped' || instance.position !== null,
      )
      ? 1
      : 0
  }

  const router: Router = createRouter({
    now: clock.now,
    after,
    destinations: () => store.resolved(),
    silences: () => store.silences(),
    publish: (input) => {
      try {
        inbox.publish(input)
      } catch (error) {
        log('the notification could not be written to the inbox', error)
      }
    },
    isOpen: (key) => events.open(key),
    exposure,
    context,
    attention,
    sendOptions: options.sendOptions,
    failed: (destination, reason) =>
      events.append({ tier: 'notice', code: 'channel.failed', subject: destination, detail: reason }),
    ...(options.groupWaitMs === undefined ? {} : { groupWaitMs: options.groupWaitMs }),
    ...(options.escalateAfterMs === undefined ? {} : { escalateAfterMs: options.escalateAfterMs }),
  })
  const stops: (() => void)[] = [events.subscribe((event) => router.handle(event))]
  // 急停执行了（交易模块的 risk.estop）：记一条 notice——是人自己按的，进事件流与通知中心，不推手机。
  if (scope.trading)
    stops.push(
      scope.trading.onEstop((result) =>
        events.append({
          tier: 'notice',
          code: 'estop.done',
          subject: 'trading',
          detail: `canceled ${result.canceled.length}, cancel requested ${result.requested.length}, kept ${result.kept.length}, failed ${result.failed.length}, open positions ${result.positions.length}`,
          at: result.at,
        }),
      ),
    )

  // ---- 价格告警的判定 ----
  const watches = new Map<string, Subscription>()

  const sourceFor = (symbol: string): { info: SourceInfo; source: ServedSource } | null => {
    const venue = venueOf(symbol)
    const info = scope.sources
      .list()
      .find(
        (item) =>
          item.state === 'ready' && servesBars(item) && item.venues.some((name) => name.toUpperCase() === venue),
      )
    if (!info) return null
    const source = scope.resolve(info.id, scope.clock)
    return source ? { info, source } : null
  }

  const take = (symbol: string, subscription: Subscription, ticks: readonly Tick[]) => {
    if (ticks.length === 0) return
    const fired = findTriggers(store.prices().alerts, symbol, subscription.watch, ticks)
    if (fired.length === 0) return
    const seen = new Set(store.prices().log.map((item) => item.id))
    store.setPrices(recordAlerts(store.prices(), fired, [], newId))
    const fresh = store.prices().log.filter((item) => !seen.has(item.id))
    for (const item of fresh) announce(item)
  }

  const announce = (trigger: AlertTrigger) =>
    events.append({
      tier: 'action',
      code: 'alert.price',
      subject: trigger.symbol,
      key: priceKey(trigger.alert),
      ref: trigger.id,
      detail: noticeText({
        id: trigger.id,
        alert: trigger.alert,
        symbol: trigger.symbol,
        condition: trigger.condition,
        price: trigger.price,
        upper: trigger.upper,
        last: trigger.last,
        at: trigger.at,
      }),
      at: trigger.at,
    })

  const syncWatches = () => {
    const symbols = new Set(
      store
        .prices()
        .alerts.filter((alert) => alert.status === 'active')
        .map((alert) => alert.symbol),
    )
    for (const [symbol, subscription] of watches) {
      if (!symbols.has(symbol)) {
        subscription.stop()
        watches.delete(symbol)
      }
    }
    for (const symbol of symbols) {
      const found = sourceFor(symbol)
      const existing = watches.get(symbol)
      if (existing && existing.source === found?.info.id) continue
      existing?.stop()
      watches.delete(symbol)
      if (!found) continue
      const subscription: Subscription = { source: found.info.id, stop: () => {}, watch: createWatch() }
      watches.set(symbol, subscription)
      const latencyId = `source:${found.info.id}`
      try {
        const feed = found.source.feed
        subscription.stop = feed?.subscribeTrades
          ? feed.subscribeTrades({ symbol }, (trades) => {
              // 行情到达延迟：本机时钟减成交时间（含两边时钟的差，只当量级看）。
              const last = trades.at(-1)
              if (last) monitor.latency(latencyId, Math.max(0, clock.now() - last.time))
              take(
                symbol,
                subscription,
                trades.map((trade) => ({ time: trade.time, price: trade.price })),
              )
            })
          : (found.source.subscribeQuotes?.([symbol], (quotes) => {
              const quote = quotes.get(symbol)
              if (quote) take(symbol, subscription, [{ time: clock.now(), price: quote.last }])
            }) ?? (() => {}))
      } catch (error) {
        // 数据源认不得这个品种：不盯它，别的告警照常判断。
        log(`price alert: cannot watch ${symbol}`, error)
      }
    }
  }

  // 数据源清单变了（连上了、断了、配好了）：之前没盯上的补订，数据源换了的重订。
  stops.push(scope.sources.subscribe(syncWatches))
  stops.push(
    clock.every(1000, () => {
      const expired = dueAlerts(store.prices().alerts, clock.now())
      if (expired.length > 0) store.setPrices(recordAlerts(store.prices(), [], expired, newId))
      router.tick()
      syncWatches()
    }),
  )
  syncWatches()

  // ---- 监控规则的判定 ----
  const evaluateRules = () => {
    const components = monitor.health.snapshot()
    for (const rule of store.rules()) {
      for (const component of components) {
        const matches = rule.target === 'instance:*' ? component.kind === 'instance' : component.id === rule.target
        if (!matches) continue
        const value = rule.metric === 'errors' ? component.errors.count : (component.latency?.p95 ?? null)
        const key = `alert.health:${rule.id}:${component.id}`
        const hit = value !== null && value >= rule.threshold
        if (hit && !events.open(key))
          events.append({
            tier: rule.tier,
            code: 'alert.health',
            subject: component.name,
            detail: `${rule.name}: ${rule.metric === 'errors' ? 'errors in window' : 'latency p95 ms'} ${value} >= ${rule.threshold}`,
            key,
          })
        else if (!hit && events.open(key)) events.resolve(key)
      }
    }
  }
  stops.push(monitor.subscribe(evaluateRules))

  return {
    monitor,
    attention: { report: (value) => activity.report(value), store: attention },
    view: () => ({
      ...monitor.snapshot(),
      alerts: {
        prices: store.prices(),
        rules: store.rules(),
        silences: store.silences(),
        destinations: store.destinations(),
        deliveries: router.deliveries(),
        escalated: router.escalatedKeys().map((key) => key.slice('alert.price:'.length)),
      },
    }),
    act(action) {
      const outcome = applyAlertAction(store.prices(), action, clock.now(), newId)
      if (outcome.book !== store.prices()) store.setPrices(outcome.book)
      if (action.type === 'delete') events.resolve(priceKey(action.id))
      if (action.type === 'clearLog')
        for (const event of events.list()) if (event.code === 'alert.price' && event.key) events.resolve(event.key)
      syncWatches()
      return outcome.result
    },
    ack: (id) => {
      if (!events.open(priceKey(id))) return false
      events.resolve(priceKey(id))
      return true
    },
    rules: {
      addRule: (rule) => {
        const added = store.addRule(rule)
        evaluateRules()
        return added
      },
      removeRule: (id) => store.removeRule(id),
    },
    silences: { addSilence: (silence) => store.addSilence(silence), removeSilence: (id) => store.removeSilence(id) },
    destinations: {
      addDestination: (input) => store.addDestination(input),
      removeDestination: (id) => store.removeDestination(id),
      setEnabled: (id, enabled) => store.setEnabled(id, enabled),
    },
    async test(id) {
      const destination = store.resolve(id)
      if (!destination) return null
      return sendWebhookText(
        destination,
        '[测试] KATANA 通知渠道连通性测试',
        { code: 'channel.test', at: clock.now() },
        options.sendOptions,
      )
    },
    settled: () => router.settled(),
    close() {
      for (const stop of stops.splice(0)) stop()
      for (const subscription of watches.values()) subscription.stop()
      watches.clear()
      router.close()
      attention.close()
      monitor.close()
    },
  }
}
