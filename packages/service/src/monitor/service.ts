// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 测试消息的正文这一版只有中文（同 alerts/webhook.ts 的说明） */
// 监控与告警服务（#1991 M1）：把监控（monitor.ts）、告警存档（alerts/store.ts）、通知路由（alerts/router.ts）和服务端的判定装在一起，
// 页面关着照常跑（决策记录 0041：判定在服务里）。判定两种：
// - 价格告警：盯着生效告警的品种，按逐笔判断（没有逐笔就按 24 小时行情的推送），判定的纯核心是 @katanaview/alerts（前端原来用的那一份）；
// - 监控规则：目标组件的读数（窗口内错误数、延迟 p95）到了阈值，按规则的级别出事件；读数掉回去就解除。
// 触发都是事件（带级别），由路由决定进通知中心、推不推手机。只有主范围有这一套（测试车道没有：车道各有手动时钟，用不着）。

import { createHash } from 'node:crypto'
import { findTelegramChats, type TelegramChats } from '../alerts/telegram-chats.ts'
import {
  applyAlertAction,
  createWatch,
  dueAlerts,
  findTriggers,
  recordAlerts,
  type AlertAction,
  type AlertResult,
  type AlertTrigger,
  type Message,
  type PriceAlert,
  type Tick,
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
import { sendEmail, type EmailSendOptions } from '../alerts/email.ts'
import { emailHtml, escapeHtml, DISCLAIMER_NOTE, type UpDown } from '../alerts/email-message.ts'
import { createBotChannels, type BotChannels, type BotLinkOptions } from '../alerts/wecom-bots.ts'
import type { BotState } from '../alerts/wecom-bot.ts'
import type { Silence } from '../alerts/router.ts'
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
  /** 邮件渠道的发送选项（测试里信任自签证书、缩短重试间隔）。 */
  emailOptions?: EmailSendOptions
  /** 企业微信智能机器人的长连接（#3104）：开发与测试换成本机假服务端的地址、缩短心跳与退避；正式不给，连官方地址。 */
  wecomBot?: BotLinkOptions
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
    destinations: (DestinationView & { botState?: BotState })[]
    deliveries: Delivery[]
    /** 推送邮件的涨跌色约定（页面同步来的外观设置，#3089）。 */
    updown: UpDown
  }
}

/**
 * 页面只读的价格告警镜像（GET /monitor/alerts）：比整份 view() 轻（没有实例表、规则、渠道）。
 * rev 是内容的指纹，没变就不用再传；at 是服务读这一份的时刻，不进指纹。
 * unjudged 是生效中、但服务现在没有行情源可盯的告警 id（数据源掉线、认不得这个品种）：它们暂时判断不了，页面照实标出来。
 */
export type AlertsView = {
  rev: string
  at: number
  alerts: PriceAlert[]
  log: AlertTrigger[]
  escalated: string[]
  unjudged: string[]
}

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
  destinations: Pick<AlertStore, 'addDestination' | 'addEmailDestination' | 'removeDestination' | 'setEnabled'>
  /** 页面同步过来的涨跌约定（外观设置）：推送邮件的涨跌色跟它（#3089）。 */
  setUpdown(value: UpDown): void
  /** 给一个渠道发一条测试消息；找不到渠道是 null。 */
  test(id: string): Promise<SendResult | null>
  /** 企业微信智能机器人渠道（#3104）：添加时的草稿连接、勾会话、重新连接。 */
  wecomBot: Pick<BotChannels, 'connect' | 'draft' | 'save' | 'cancel'> & {
    pick(id: string, picked: readonly string[]): boolean | { error: string }
    reconnect(id: string): boolean
  }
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
  /** 邮件里的涨跌色约定（#3089）；不给是默认的绿涨红跌。 */
  updown?(): UpDown
  push(message: DirectMessage): Promise<DirectOutcome[]>
}

/** 价格告警事件的键：没人确认就按路由的规矩升级；删掉这条告警或清空日志算处理掉。 */
const priceKey = (id: string) => `alert.price:${id}`

/** 价格告警条件的方向：往上的条件算涨、往下的算跌；穿越、通道这类不分方向的不上色。 */
const UP_CONDITIONS = new Set(['above', 'greater', 'up', 'upPct'])
const DOWN_CONDITIONS = new Set(['below', 'less', 'down', 'downPct'])
const toneOf = (condition: string): 'up' | 'down' | undefined =>
  UP_CONDITIONS.has(condition) ? 'up' : DOWN_CONDITIONS.has(condition) ? 'down' : undefined

const venueOf = (symbol: string) => symbol.slice(symbol.lastIndexOf('.') + 1).toUpperCase()

type Subscription = { source: string; stop: () => void; watch: Watch; ok: boolean }

const NO_SOURCE: Message = /*i18n*/ { id: 'service.alerts.noSource', message: '本机服务没有这个品种的行情源，没法判断' }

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
  const bots = createBotChannels({
    store,
    ...(options.wecomBot ? { link: options.wecomBot } : {}),
    // 长连接的心跳、退避是真定时器，状态里的时刻（几时再试、会话最近一次）也按墙上时钟，不跟范围的时钟（测试里是手动时钟）。
    now: Date.now,
    down: (name, detail) => events.append({ tier: 'notice', code: 'channel.failed', subject: name, detail }),
  })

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
    ...(options.emailOptions ? { emailOptions: options.emailOptions } : {}),
    bot: (destination, content) => bots.send(destination, content),
    updown: () => store.updown(),
    failed: (destination, reason) =>
      events.append({ tier: 'notice', code: 'channel.failed', subject: destination, detail: reason }),
    ...(options.groupWaitMs === undefined ? {} : { groupWaitMs: options.groupWaitMs }),
    ...(options.escalateAfterMs === undefined ? {} : { escalateAfterMs: options.escalateAfterMs }),
  })
  const stops: (() => void)[] = [events.subscribe((event) => router.handle(event))]
  // 存着的智能机器人渠道：开着的连上（#3104）。
  bots.sync()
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
      ...(toneOf(trigger.condition) ? { tone: toneOf(trigger.condition) } : {}),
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
    view: () => ({
      ...monitor.snapshot(),
      alerts: {
        rules: store.rules(),
        silences: store.silences(),
        destinations: store
          .destinations()
          .map((item) => (item.preset === 'wecom-bot' ? { ...item, botState: bots.state(item.id) } : item)),
        deliveries: router.deliveries(),
        updown: store.updown(),
      },
    }),
    alertsView() {
      const { alerts, log } = store.prices()
      const escalated = router.escalatedKeys().map((key) => key.slice('alert.price:'.length))
      const unjudged = alerts
        .filter((alert) => alert.status === 'active' && !watches.get(alert.symbol)?.ok)
        .map((alert) => alert.id)
      const rev = createHash('sha1')
        .update(JSON.stringify({ alerts, log, escalated, unjudged }))
        .digest('hex')
        .slice(0, 16)
      return { rev, at: clock.now(), alerts, log, escalated, unjudged }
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
      addEmailDestination: (input) => store.addEmailDestination(input),
      removeDestination: (id) => {
        const removed = store.removeDestination(id)
        bots.sync()
        return removed
      },
      setEnabled: (id, enabled) => {
        const changed = store.setEnabled(id, enabled)
        bots.sync()
        return changed
      },
    },
    wecomBot: {
      connect: (botId, secret) => bots.connect(botId, secret),
      draft: (id) => bots.draft(id),
      save: (id, input) => bots.save(id, input),
      cancel: (id) => bots.cancel(id),
      pick: (id, picked) => store.setBotPicked(id, picked),
      reconnect: (id) => bots.reconnect(id),
    },
    setUpdown: (value) => store.setUpdown(value),
    async test(id) {
      const destination = store.resolve(id)
      if (!destination) return null
      if (destination.preset === 'wecom-bot') return bots.test(destination)
      if (destination.preset === 'email') {
        const subject = '[KATANA] 测试邮件：通知渠道连通性测试'
        const lines = [
          '这是一封测试邮件：收到它，说明 KATANAview 能经这个邮箱把告警发给你。',
          `发信服务器 ${destination.host}:${destination.port}（${destination.security === 'ssl' ? 'SSL' : destination.security === 'starttls' ? 'STARTTLS' : '不加密'}）`,
        ]
        const footer = ['来源：KATANAview 本机服务（测试发送）', DISCLAIMER_NOTE]
        const body = lines
          .map((line) => `<p style="margin:0 0 12px;line-height:1.6">${escapeHtml(line)}</p>`)
          .join('\n')
        return sendEmail(
          destination,
          { subject, text: [...lines, '', '—', ...footer].join('\n'), html: emailHtml(subject, body, footer) },
          options.emailOptions,
        )
      }
      return sendWebhookText(
        destination,
        '[测试] KATANA 通知渠道连通性测试',
        { code: 'channel.test', at: clock.now() },
        options.sendOptions,
      )
    },
    telegramChats: (token) => findTelegramChats(token, options.sendOptions?.fetch),
    reports: {
      list: () => store.destinations(),
      updown: () => store.updown(),
      push: (message) => router.push(message),
    },
    settled: () => router.settled(),
    close() {
      for (const stop of stops.splice(0)) stop()
      for (const subscription of watches.values()) subscription.stop()
      watches.clear()
      router.close()
      bots.close()
      monitor.close()
    },
  }
}
