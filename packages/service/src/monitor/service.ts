// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 测试消息的正文这一版只有中文（同 alerts/webhook.ts 的说明） */
// 监控与告警服务（#1991 M1）：把监控（monitor.ts）、告警存档（alerts/store.ts）、通知路由（alerts/router.ts）和服务端的判定装在一起，
// 页面关着照常跑（决策记录 0041：判定在服务里）。判定三种：
// - 价格告警：盯着生效告警的品种，按逐笔判断（没有逐笔就按 24 小时行情的推送），判定的纯核心是 @katanaview/alerts（前端原来用的那一份）；
// - 按 K 线判定的提醒（指标、画线、策略信号）：watch-alerts.ts；
// - 监控规则：目标组件的读数（窗口内错误数、延迟 p95）到了阈值，按规则的级别出事件；读数掉回去就解除。
// 触发都是事件（带级别），由路由决定进通知中心、推不推手机。只有主范围有这一套（测试车道没有：车道各有手动时钟，用不着）。

import { createHash } from 'node:crypto'
import { findTelegramChats, type TelegramChats } from '../alerts/telegram-chats.ts'
import {
  applyAlertAction,
  createWatch,
  dueAlerts,
  findTriggers,
  markSeen,
  recordAlerts,
  type AlertAction,
  type AlertBook,
  type AlertResult,
  type AlertTrigger,
  type Message,
  type PriceAlert,
  type Tick,
  type Watch,
  type WatchFault,
} from '@katanaview/alerts'
import { frameMs } from '@katanaview/market/frames'
import type { ServedSource } from '@katanaview/market/wire/source'
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import { servesBars } from '@katanaview/market/wire/protocol'
import type { InboxStore } from '../inbox/store.ts'
import type { SecretVault } from '../secrets/vault.ts'
import type { SourceScope } from '../sources.ts'
import { createRouter, type Delivery, type DirectMessage, type DirectOutcome, type Router } from '../alerts/router.ts'
import { createAlertStore, type AlertStore, type DestinationView, type HealthRule } from '../alerts/store.ts'
import { missedText, noticeText, sendWebhookText, type SendOptions, type SendResult } from '../alerts/webhook.ts'
import type { Silence } from '../alerts/router.ts'
import { createScriptRunner } from '../research/script-runner.ts'
import { createWatchNotices } from './watch-notices.ts'
import { createWatchAlerts, isWatched, type AlertScripts, type WatchResult } from './watch-alerts.ts'
import type { EngineConnections } from '../engines/engine-process.ts'
import { createMonitor, type AccountConnectionInfo, type Monitor, type MonitorSnapshot } from './monitor.ts'

export type MonitorServiceOptions = {
  scope: SourceScope
  inbox: InboxStore
  vault: SecretVault
  /** 存档放在 <dataDir>/alerts.json；不给只在内存。 */
  dataDir?: string
  accounts?: { list(): readonly AccountConnectionInfo[]; watch(listener: () => void): () => void }
  /** 面板起的引擎（engines/engine-process.ts）。只有它起的引擎，成交、止损这些由面板推手机；接外部引擎时不推。 */
  managedEngine?: Pick<EngineConnections, 'managed' | 'watch'>
  /** 测试里换成假的 fetch、短的超时。 */
  sendOptions?: SendOptions
  /** 定时器（路由合并窗口用）；默认 setTimeout。 */
  after?: (ms: number, run: () => void) => () => void
  groupWaitMs?: number
  escalateAfterMs?: number
  /** 指标脚本的提醒用的脚本线程；默认自己起一个（用到才起），不跟回测排队。 */
  scripts?: AlertScripts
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
 * unjudged 是生效中、但服务现在没有行情源可盯的告警 id（数据源掉线、认不得这个品种）：它们暂时判断不了，页面照实标出来。
 * 提醒里「判断到哪一根」（seen）是服务自己记的，每根 K 线都变：给页面的一律是 null，免得每根都重传一遍。
 */
export type AlertsView = {
  rev: string
  at: number
  alerts: PriceAlert[]
  log: AlertTrigger[]
  escalated: string[]
  unjudged: string[]
  /** unjudged 里按 K 线判定的那些为什么没在看（价格告警只有「没有行情源」一种，不在这里）。 */
  faults: Record<string, WatchFault>
}

export type MonitorService = {
  /** 面板要退出、引擎跟着停时发一条。 */
  engineClosing(): Promise<void>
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

/** 好几条错过的合成一条说明的事件键；确认其中任何一条、清空日志都算处理掉。 */
const MISSED_KEY = 'alert.missed'
/** 重启、重连以后各品种的 K 线先后补齐，等这么久再一起说（起步值）。 */
const MISSED_WAIT = 3000

const venueOf = (symbol: string) => symbol.slice(symbol.lastIndexOf('.') + 1).toUpperCase()

type Subscription = { source: string; stop: () => void; watch: Watch; ok: boolean }

/** 是不是真没在看：推送断了、靠定时取数的还在判，只是写明。 */
const unwatched = (fault: WatchFault | null | undefined) => fault != null && fault.code !== 'polling'

const NO_SOURCE: Message = /*i18n*/ { id: 'service.alerts.noSource', message: '本机服务没有这个品种的行情源，没法判断' }

/** stderr 要出这台机器到手机上：账户号、UUID 和长串（密钥、签名、令牌的形状）先抹掉。 */
export const redactReason = (text: string): string =>
  text.replace(
    /(?<![\w-])\d{12,}(?![\w-])|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|(?<![A-Za-z0-9+_=-])(?=[A-Za-z0-9+_=-]*\d)[A-Za-z0-9+_=-]{24,}/gi,
    '***',
  )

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
  const router: Router = createRouter({
    now: clock.now,
    after,
    pushes: (event) =>
      event.code.startsWith('engine.') && event.code !== 'engine.report' && options.managedEngine?.managed() === true,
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
  // 面板起的引擎没有看护进程，重启与放弃由面板自己记（引擎已经死了，发不出这条）。
  if (options.managedEngine) {
    let link = ''
    stops.push(
      options.managedEngine.watch((state) => {
        // 没就绪过的起不来（含被引擎锁拒掉）不推：人就在屏幕前，或者那台引擎归看护进程
        if (
          options.managedEngine?.managed() &&
          state.link !== link &&
          (state.link === 'restarting' || state.link === 'failed')
        )
          events.append({
            tier: 'notice',
            code: 'engine.restart',
            subject: state.link === 'failed' ? '引擎停了，没能重新拉起' : '引擎异常退出，正在重新拉起',
            detail: redactReason(state.reason ?? '').slice(-300),
          })
        link = state.link
      }),
    )
  }
  // 急停执行了（交易模块的 risk.estop）：记一条 notice——是人自己按的，进事件流与通知中心，不推手机。
  if (scope.trading)
    stops.push(
      scope.trading.onEstop((result) =>
        events.append({
          tier: 'notice',
          code: 'estop.done',
          subject: 'trading',
          detail: `canceled ${result.canceled.length}, cancel requested ${result.requested.length}, kept ${result.kept.length}, failed ${result.failed.length}, ${result.okxUnconfirmed ? 'could not confirm with OKX, ' : ''}open positions ${result.positions.length}`,
          at: result.at,
        }),
      ),
    )

  // ---- 价格告警的判定 ----
  const watches = new Map<string, Subscription>()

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

  const take = (symbol: string, subscription: Subscription, ticks: readonly Tick[]) => {
    if (ticks.length === 0) return
    const fired = findTriggers(store.prices().alerts, symbol, subscription.watch, ticks)
    if (fired.length === 0) return
    save(recordAlerts(store.prices(), fired, [], newId))
  }

  /** 存下新的一份，把多出来的触发报出去。 */
  const save = (book: AlertBook) => {
    if (book === store.prices()) return
    const known = new Set(store.prices().log.map((item) => item.id))
    store.setPrices(book)
    for (const item of book.log.filter((entry) => !known.has(entry.id)))
      if (item.watch?.missed) tellMissed(item)
      else if (!item.watch?.late) announce(item)
  }

  // ---- 按 K 线判定的提醒 ----
  let missed: AlertTrigger[] = []
  let cancelMissed: (() => void) | null = null
  const tellMissed = (trigger: AlertTrigger) => {
    missed.push(trigger)
    cancelMissed ??= after(MISSED_WAIT, () => {
      const all = missed
      missed = []
      cancelMissed = null
      events.append({
        tier: 'action',
        code: 'alert.missed',
        subject: [...new Set(all.map((item) => item.symbol))].slice(0, 5).join('、'),
        key: MISSED_KEY,
        ref: all[0]!.id,
        detail: missedText(all),
      })
    })
  }

  const ownScripts = options.scripts ? null : createScriptRunner()
  const bars = createWatchAlerts({
    now: clock.now,
    alerts: () => store.prices().alerts.filter(isWatched),
    feedOf: (symbol) => {
      const found = sourceFor(symbol)
      return found?.source.feed ? { id: found.info.id, feed: found.source.feed } : null
    },
    scripts: options.scripts ?? ownScripts!,
    commit: (results: readonly WatchResult[]) => {
      let book = store.prices()
      for (const { id, armedAt, bar, skipped, hits } of results) {
        const alert = book.alerts.find((item) => item.id === id)
        if (alert?.status !== 'active' || alert.armedAt !== armedAt) continue
        // 进度跟触发记录一起存：中间停机也不会只存了一半，再响一次。
        book = recordAlerts(book, hits, [], newId)
        book = markSeen(book, [{ id, armedAt, bar, ...(skipped ? { skipped } : {}) }])
      }
      const stopped = book.alerts.some((alert, i) => alert.status !== store.prices().alerts[i]?.status)
      save(book)
      if (stopped) syncWatches()
    },
    log,
  })

  const notices = createWatchNotices({
    now: clock.now,
    stepOf: ({ watch }) => frameMs(watch.interval) ?? 0,
    append: (event) => events.append(event),
    resolve: (key) => events.resolve(key),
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
        at: trigger.at,
        ...(trigger.watch ? { watch: trigger.watch } : {}),
      }),
      at: trigger.at,
    })

  const syncWatches = () => {
    const symbols = new Set(
      store
        .prices()
        .alerts.filter((alert) => alert.status === 'active' && !alert.watch)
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
      const subscription: Subscription = { source: found.info.id, stop: () => {}, watch: createWatch(), ok: true }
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
        subscription.ok = false
        log(`price alert: cannot watch ${symbol}`, error)
      }
    }
    bars.sync()
  }

  // 数据源清单变了（连上了、断了、配好了）：之前没盯上的补订，数据源换了的重订。
  stops.push(scope.sources.subscribe(syncWatches))
  stops.push(
    clock.every(1000, () => {
      // 按 K 线判的：到期之前收的都判完了才算到期，这期间写「等最后一次判定」。
      const expired = dueAlerts(store.prices().alerts, clock.now()).filter((id) => {
        const alert = store.prices().alerts.find((item) => item.id === id)!
        return !isWatched(alert) || bars.done(alert)
      })
      if (expired.length > 0) store.setPrices(recordAlerts(store.prices(), [], expired, newId))
      router.tick()
      syncWatches()
      bars.tick()
      notices.tick(
        store
          .prices()
          .alerts.filter(isWatched)
          .filter((alert) => alert.status === 'active'),
        (alert) => {
          const fault = bars.fault(alert)
          return unwatched(fault) ? fault : null
        },
      )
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
    // 组件没了（实例删了、连接移走）或规则删了，它名下的告警没有对象了
    const known = new Set(components.map((component) => component.id))
    const rules = new Set(store.rules().map((rule) => rule.id))
    for (const event of events.list())
      if (event.code === 'alert.health' && event.key && event.resolvedAt === null) {
        const [, ruleId = '', ...id] = event.key.split(':')
        if (!known.has(id.join(':')) || !rules.has(ruleId)) events.resolve(event.key)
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
      const { log } = store.prices()
      const alerts = store
        .prices()
        .alerts.map((alert) => (alert.watch ? { ...alert, watch: { ...alert.watch, seen: null } } : alert))
      const escalated = router
        .escalatedKeys()
        .flatMap((key) => (key.startsWith('alert.price:') ? [key.slice('alert.price:'.length)] : []))
      const active = alerts.filter((alert) => alert.status === 'active')
      const faults = Object.fromEntries(
        active.flatMap((alert) => {
          const fault = alert.watch ? bars.fault(alert) : null
          return fault ? [[alert.id, fault]] : []
        }),
      )
      const unjudged = active
        .filter((alert) => (alert.watch ? unwatched(faults[alert.id]) : !watches.get(alert.symbol)?.ok))
        .map((alert) => alert.id)
      const rev = createHash('sha1')
        .update(JSON.stringify({ alerts, log, escalated, unjudged, faults }))
        .digest('hex')
        .slice(0, 16)
      return { rev, at: clock.now(), alerts, log, escalated, unjudged, faults }
    },
    act(action) {
      const outcome = applyAlertAction(store.prices(), action, clock.now(), newId)
      // 建（或恢复）一条服务没有行情源可盯的告警：照实回答，不建成一条永远不触发的告警。
      if (outcome.result.ok && (action.type === 'create' || action.type === 'resume')) {
        const symbol =
          action.type === 'create' ? action.symbol : outcome.book.alerts.find((item) => item.id === action.id)?.symbol
        if (symbol !== undefined && !infoFor(symbol)) return { ok: false, message: NO_SOURCE }
      }
      if (outcome.book !== store.prices()) store.setPrices(outcome.book)
      if (action.type === 'delete') events.resolve(priceKey(action.id))
      if (action.type === 'clearLog') events.resolve(MISSED_KEY)
      if (action.type === 'clearLog')
        for (const event of events.list()) if (event.code === 'alert.price' && event.key) events.resolve(event.key)
      syncWatches()
      return outcome.result
    },
    ack: (id) => {
      const late = events.open(MISSED_KEY) && store.prices().log.some((item) => item.alert === id && item.watch?.missed)
      if (late) events.resolve(MISSED_KEY)
      return events.resolve(priceKey(id)) > 0 || late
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
    // 关面板会连引擎一起停：退出前直接发（不走 10 秒合并窗口），最多等 3 秒，发不出也照常退出。
    async engineClosing() {
      const sends = store
        .resolved()
        .filter((destination) => destination.enabled)
        .map((destination) =>
          sendWebhookText(
            destination,
            '[通知] 引擎随面板停了：策略不再运行，已挂在交易所的止损还在。',
            { code: 'engine.restart', at: clock.now() },
            options.sendOptions,
          ).catch(() => {}),
        )
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([Promise.all(sends), new Promise((done) => (timer = setTimeout(done, 3000)))])
      clearTimeout(timer)
    },
    async settled() {
      await bars.settled()
      await router.settled()
    },
    close() {
      for (const stop of stops.splice(0)) stop()
      for (const subscription of watches.values()) subscription.stop()
      watches.clear()
      bars.close()
      cancelMissed?.()
      void ownScripts?.close()
      router.close()
      monitor.close()
    },
  }
}
