// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 测试消息的正文这一版只有中文（同 alerts/webhook.ts 的说明） */
// 监控与告警服务（#1991 M1）：把监控（monitor.ts）、告警存档（alerts/store.ts）、通知路由（alerts/router.ts）和服务端的判定装在一起，
// 页面关着照常跑（决策记录 0041：判定在服务里）。判定两种：
// - 价格告警：盯着生效告警的品种，按逐笔判断（没有逐笔就按 24 小时行情的推送）；日涨跌幅类按带昨收的行情，分时均价类按走完的一分钟 K
//   （average-watch.ts）。判定的纯核心是 @katanaview/alerts；
// - 监控规则：目标组件的读数（窗口内错误数、延迟 p95）到了阈值，按规则的级别出事件；读数掉回去就解除。
// 触发都是事件（带级别），由路由决定进通知中心、推不推手机。

import { createHash } from 'node:crypto'
import { findTelegramChats, type TelegramChats } from '../alerts/telegram-chats.ts'
import {
  applyAlertAction,
  conditionKind,
  createChangeWatch,
  createWatch,
  dueAlerts,
  findAverageTriggers,
  findChangeTriggers,
  findTriggers,
  recordAlerts,
  type AlertAction,
  type AlertHit,
  type AlertResult,
  type AlertTrigger,
  type ChangeWatch,
  type Message,
  type PriceAlert,
  type Watch,
} from '@katanaview/alerts'
import type { ServedSource } from '@katanaview/market/wire/source'
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import { servesBars } from '@katanaview/market/wire/protocol'
import type { InboxStore } from '../inbox/store.ts'
import type { SecretVault } from '../secrets/vault.ts'
import type { SourceScope } from '../sources.ts'
import { createRouter, type Delivery, type DirectMessage, type DirectOutcome, type Router } from '../alerts/router.ts'
import { createAlertStore, type AlertStore, type DestinationView, type HealthRule } from '../alerts/store.ts'
import { noticeText, sendWebhookText, type SendOptions, type SendResult } from '../alerts/webhook.ts'
import type { Silence } from '../alerts/router.ts'
import { createAverageWatch } from './average-watch.ts'
import { quoteDay } from './quote-day.ts'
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
    rules: readonly HealthRule[]
    silences: readonly Silence[]
    destinations: DestinationView[]
    deliveries: Delivery[]
  }
}

/**
 * 页面只读的价格告警镜像（GET /monitor/alerts）：比整份 view() 轻（没有实例表、规则、渠道）。
 * rev 是内容的指纹，没变就不用再传；at 是服务读这一份的时刻，不进指纹。
 * unjudged 是生效中、但现在判断不了的告警 id 与原因（UnjudgedReason），页面照实标出来。
 */
export type AlertsView = {
  rev: string
  at: number
  alerts: PriceAlert[]
  log: AlertTrigger[]
  escalated: string[]
  unjudged: Record<string, UnjudgedReason>
}

/** source：没有行情源可盯（掉线、认不得这个品种）；prevClose：行情里没有昨收；bars：取不到一分钟 K。 */
export type UnjudgedReason = 'source' | 'prevClose' | 'bars'

export type MonitorService = {
  view(): MonitorView
  alertsView(): AlertsView
  monitor: Monitor
  /** 价格告警的增删改（和前端的 AlertAction 同一份）。 */
  act(action: AlertAction): AlertResult
  /** 确认一条价格告警的触发：解除它的待处理事件，不再升级。找不到是 false。 */
  ack(id: string): boolean
  rules: Pick<AlertStore, 'addRule' | 'removeRule'>
  silences: Pick<AlertStore, 'addSilence' | 'removeSilence'>
  destinations: Pick<AlertStore, 'addDestination' | 'removeDestination' | 'setEnabled'>
  /** 给一个渠道发一条测试消息；找不到渠道是 null。 */
  test(id: string): Promise<SendResult | null>
  /** 用机器人 token 找它收到过消息的对话（给 Telegram 渠道自动填对话号）。 */
  telegramChats(token: string): Promise<TelegramChats>
  /** 任务报告推送（#2774）走的通知渠道：列出可选的渠道（不含地址），点名发送经路由（静默、隔离、重试、投递记录）。 */
  reports: ReportChannels
  /** 等路由里在飞的发送完（测试用）。 */
  settled(): Promise<void>
  close(): void
}

export type ReportChannels = {
  list(): DestinationView[]
  push(message: DirectMessage): Promise<DirectOutcome[]>
}

/** 价格告警事件的键：没人确认就按路由的规矩升级；删掉这条告警或清空日志算处理掉。 */
const priceKey = (id: string) => `alert.price:${id}`

const venueOf = (symbol: string) => symbol.slice(symbol.lastIndexOf('.') + 1).toUpperCase()

type Subscription<State> = { source: string; stop: () => void; state: State; ok: boolean }
type QuoteChange = { watch: ChangeWatch; noPrevClose: boolean }

/**
 * 分时均价类到期后最多再等多久补判。依据：每分钟问一次，头一次加失败重试 2 次（同推送的重试次数，#733），共 3 次。
 * 从服务看到它到期起算：服务停着的时候到期的，起来以后也有这几次机会。
 */
const EXPIRY_GRACE = 3 * 60_000

/** 这条告警靠哪种行情判。 */
const judgedBy = ({ condition }: PriceAlert): 'price' | 'change' | 'average' => {
  const kind = conditionKind(condition)
  return kind === 'change' || kind === 'average' ? kind : 'price'
}

const servesMinutes = ({ capabilities: { bars } }: SourceInfo) =>
  bars?.ok === true && (bars.intervals === undefined || bars.intervals === 'all' || bars.intervals.list.includes('M1'))

const NO_SOURCE: Message = /*i18n*/ { id: 'service.alerts.noSource', message: '本机服务没有这个品种的行情源，没法判断' }
const NO_QUOTES: Message = /*i18n*/ { id: 'service.alerts.noQuotes', message: '这个数据源没有实时行情，没法判断涨跌幅' }
const NO_MINUTES: Message = /*i18n*/ { id: 'service.alerts.noMinutes', message: '这个数据源没有一分钟 K，没法判断均价' }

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

  const router: Router = createRouter({
    now: clock.now,
    after:
      options.after ??
      ((ms, run) => {
        const timer = setTimeout(run, ms)
        timer.unref()
        return () => clearTimeout(timer)
      }),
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
    // 监控规则的事件键是 alert.health:<规则号>:<组件>：规则选了渠道就只发给它们。
    routeOf: (event) => {
      const [code, ruleId] = event.key?.split(':') ?? []
      return code === 'alert.health' ? store.rules().find((rule) => rule.id === ruleId)?.destinations : undefined
    },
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
  const prices = new Map<string, Subscription<Watch>>()
  const changes = new Map<string, Subscription<QuoteChange>>()

  const infoFor = (symbol: string): SourceInfo | null => {
    const venue = venueOf(symbol)
    return (
      scope.sources
        .list()
        .find(
          (item) =>
            item.state === 'ready' && servesBars(item) && item.venues.some((name) => name.toUpperCase() === venue),
        ) ?? null
    )
  }

  const sourceFor = (symbol: string): { info: SourceInfo; source: ServedSource } | null => {
    const info = infoFor(symbol)
    if (!info) return null
    const source = scope.resolve(info.id, scope.clock)
    return source ? { info, source } : null
  }

  /** 命中的记进告警簿，并各出一个事件。 */
  const record = (fired: readonly AlertHit[]) => {
    if (fired.length === 0) return
    const seen = new Set(store.prices().log.map((item) => item.id))
    store.setPrices(recordAlerts(store.prices(), fired, [], newId))
    const fresh = store.prices().log.filter((item) => !seen.has(item.id))
    for (const item of fresh.reverse()) announce(item)
  }

  const averages = createAverageWatch({
    now: clock.now,
    feedOf: (symbol) => {
      const found = sourceFor(symbol)
      return found?.source.feed ? { source: found.info.id, feed: found.source.feed } : null
    },
    onCrosses: (symbol, crosses) => record(findAverageTriggers(store.prices().alerts, symbol, crosses)),
    log,
  })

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
        ...(trigger.reading === undefined ? {} : { reading: trigger.reading }),
        at: trigger.at,
      }),
      at: trigger.at,
    })

  /** 一组品种各订一份行情：不要的退订，数据源换了的重订；没有数据源的不盯。订不上（数据源认不得这个品种）只记一笔，别的照常。 */
  const syncSubscriptions = <State>(
    current: Map<string, Subscription<State>>,
    symbols: ReadonlySet<string>,
    create: () => State,
    open: (symbol: string, state: State, info: SourceInfo, source: ServedSource) => (() => void) | undefined,
  ) => {
    for (const [symbol, subscription] of current) {
      if (symbols.has(symbol)) continue
      subscription.stop()
      current.delete(symbol)
    }
    for (const symbol of symbols) {
      const found = sourceFor(symbol)
      const existing = current.get(symbol)
      if (existing && existing.source === found?.info.id) continue
      existing?.stop()
      current.delete(symbol)
      if (!found) continue
      const subscription: Subscription<State> = { source: found.info.id, stop: () => {}, state: create(), ok: true }
      current.set(symbol, subscription)
      try {
        subscription.stop = open(symbol, subscription.state, found.info, found.source) ?? (() => {})
      } catch (error) {
        subscription.ok = false
        log(`price alert: cannot watch ${symbol}`, error)
      }
    }
  }

  const openPrices = (symbol: string, watch: Watch, info: SourceInfo, source: ServedSource) =>
    source.feed?.subscribeTrades
      ? source.feed.subscribeTrades({ symbol }, (trades) => {
          // 行情到达延迟：本机时钟减成交时间（含两边时钟的差，只当量级看）。
          const last = trades.at(-1)
          if (last) monitor.latency(`source:${info.id}`, Math.max(0, clock.now() - last.time))
          const ticks = trades.map((trade) => ({ time: trade.time, price: trade.price }))
          record(findTriggers(store.prices().alerts, symbol, watch, ticks))
        })
      : source.subscribeQuotes?.([symbol], (quotes) => {
          const quote = quotes.get(symbol)
          if (quote)
            record(findTriggers(store.prices().alerts, symbol, watch, [{ time: clock.now(), price: quote.last }]))
        })

  const openChanges = (symbol: string, state: QuoteChange, _info: SourceInfo, source: ServedSource) =>
    source.subscribeQuotes?.([symbol], (quotes) => {
      const quote = quotes.get(symbol)
      if (!quote) return
      const { last, prevClose } = quote
      state.noPrevClose = prevClose === undefined
      const time = clock.now()
      const session = quoteDay(symbol, time)
      if (!session) return
      record(
        findChangeTriggers(store.prices().alerts, symbol, state.watch, { time, price: last, prevClose, ...session }),
      )
    })

  const syncWatches = () => {
    const wanted = { price: new Set<string>(), change: new Set<string>(), average: new Set<string>() }
    for (const alert of store.prices().alerts) if (alert.status === 'active') wanted[judgedBy(alert)].add(alert.symbol)
    syncSubscriptions(prices, wanted.price, createWatch, openPrices)
    syncSubscriptions(changes, wanted.change, () => ({ watch: createChangeWatch(), noPrevClose: false }), openChanges)
    averages.tick(wanted.average)
  }

  /** 生效的告警现在为什么没法判断；判断得了是 null。 */
  const blockedBy = (alert: PriceAlert): UnjudgedReason | null => {
    const kind = judgedBy(alert)
    if (kind === 'average') {
      if (!infoFor(alert.symbol)) return 'source'
      return averages.failed(alert.symbol) ? 'bars' : null
    }
    const subscription = (kind === 'price' ? prices : changes).get(alert.symbol)
    if (!subscription?.ok) return 'source'
    return kind === 'change' && changes.get(alert.symbol)?.state.noPrevClose ? 'prevClose' : null
  }

  /** 建、改、恢复之前：这条告警永远判断不了的话，照实回答原因，不建成一条不会响的告警。 */
  const refusal = (alert: PriceAlert): Message | null => {
    const info = infoFor(alert.symbol)
    if (!info) return NO_SOURCE
    const kind = judgedBy(alert)
    if (kind === 'change' && info.capabilities.quotes?.ok !== true) return NO_QUOTES
    if (kind === 'average' && !servesMinutes(info)) return NO_MINUTES
    return null
  }

  /** 到期还没判完的分时均价告警：id → 看到它到期的时刻。 */
  const waiting = new Map<string, number>()
  /** 现在该改成已过期的：分时均价类先把到期前走完的分钟判完（分钟 K 总是晚几秒才来），最多等 EXPIRY_GRACE。 */
  const dueNow = (): string[] => {
    const now = clock.now()
    const { alerts } = store.prices()
    const due = new Set(dueAlerts(alerts, now))
    for (const id of waiting.keys()) if (!due.has(id)) waiting.delete(id)
    return alerts.flatMap((alert) => {
      if (!due.has(alert.id)) return []
      if (judgedBy(alert) !== 'average' || averages.judgedBefore(alert.symbol, alert.expiresAt!)) return [alert.id]
      const since = waiting.get(alert.id) ?? now
      waiting.set(alert.id, since)
      return now - since >= EXPIRY_GRACE ? [alert.id] : []
    })
  }

  // 数据源清单变了（连上了、断了、配好了）：之前没盯上的补订，数据源换了的重订。
  stops.push(scope.sources.subscribe(syncWatches))
  stops.push(
    clock.every(1000, () => {
      const expired = dueNow()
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
    view: () => ({
      ...monitor.snapshot(),
      alerts: {
        rules: store.rules(),
        silences: store.silences(),
        destinations: store.destinations(),
        deliveries: router.deliveries(),
      },
    }),
    alertsView() {
      const { alerts, log } = store.prices()
      const escalated = router.escalatedKeys().map((key) => key.slice('alert.price:'.length))
      const unjudged = Object.fromEntries(
        alerts.flatMap((alert) => {
          const reason = alert.status === 'active' ? blockedBy(alert) : null
          return reason ? [[alert.id, reason]] : []
        }),
      )
      const rev = createHash('sha1')
        .update(JSON.stringify({ alerts, log, escalated, unjudged }))
        .digest('hex')
        .slice(0, 16)
      return { rev, at: clock.now(), alerts, log, escalated, unjudged }
    },
    act(action) {
      const outcome = applyAlertAction(store.prices(), action, clock.now(), newId)
      if (outcome.result.ok && (action.type === 'create' || action.type === 'edit' || action.type === 'resume')) {
        const id = action.type === 'create' ? outcome.result.id : action.id
        const alert = outcome.book.alerts.find((item) => item.id === id)
        const problem = alert ? refusal(alert) : null
        // 改的时候数据源可能只是暂时掉线：不拦，列表里标着「没法判断」。
        if (problem && !(action.type === 'edit' && problem === NO_SOURCE)) return { ok: false, message: problem }
      }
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
    telegramChats: (token) => findTelegramChats(token, options.sendOptions?.fetch),
    reports: { list: () => store.destinations(), push: (message) => router.push(message) },
    async settled() {
      await averages.settled()
      await router.settled()
    },
    close() {
      for (const stop of stops.splice(0)) stop()
      averages.close()
      for (const current of [prices, changes]) {
        for (const subscription of current.values()) subscription.stop()
        current.clear()
      }
      router.close()
      monitor.close()
    },
  }
}
