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
  blockStops,
  dueReminders,
  hasAlertPlaceholders,
  endExRight,
  rearmStops,
  findTriggers,
  markSeen,
  recordAlerts,
  recordNotice,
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
import { venueById } from '@katanaview/market/catalog'
import type { Instrument } from '@katanaview/market/instruments'
import { localClock, sessionOf, tradingDayOn } from '@katanaview/market/rules'
import { STALE_MS } from './bar-stream.ts'
import { runInBackground } from '../priority.ts'
import { frameMs } from '@katanaview/market/frames'
import type { AdjustFactor } from '@katanaview/market/adjust'
import type { ServedSource } from '@katanaview/market/wire/source'
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import { servesBars } from '@katanaview/market/wire/protocol'
import type { InboxStore } from '../inbox/store.ts'
import type { SecretVault } from '../secrets/vault.ts'
import type { SourceScope } from '../sources.ts'
import { createRouter, type Delivery, type DirectMessage, type DirectOutcome, type Router } from '../alerts/router.ts'
import {
  createAlertStore,
  type AlertStore,
  type DestinationView,
  type EmailInput,
  type HealthRule,
  type TestedSave,
} from '../alerts/store.ts'
import {
  missedText,
  noticeText,
  sendWebhookText,
  type SendOptions,
  type SendResult,
  testFailed,
} from '../alerts/webhook.ts'
import { sendEmail, type EmailDestination, type EmailSendOptions } from '../alerts/email.ts'
import { emailHtml, escapeHtml, DISCLAIMER_NOTE, type UpDown } from '../alerts/email-message.ts'
import { createBotChannels, type BotChannels, type BotLinkOptions } from '../alerts/wecom-bots.ts'
import type { BotState } from '../alerts/wecom-bot.ts'
import type { Silence } from '../alerts/router.ts'
import { createScriptRunner } from '../research/script-runner.ts'
import { createWatchNotices } from './watch-notices.ts'
import { createWatchAlerts, isWatched, type AlertScripts, type WatchResult } from './watch-alerts.ts'
import type { EngineConnections, EngineStop } from '../engines/engine-process.ts'
import { engineDowntime } from './engine-downtime.ts'
import { engineOutage } from './engine-outage.ts'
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
  /** 邮件渠道的发送选项（测试里信任自签证书、缩短重试间隔）。 */
  emailOptions?: EmailSendOptions
  /** 企业微信智能机器人的长连接（#3104）：开发与测试换成本机假服务端的地址、缩短心跳与退避；正式不给，连官方地址。 */
  wecomBot?: BotLinkOptions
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
  /** 面板退出时报告工作进程的核对结果。 */
  engineClosing(closing: Promise<EngineStop>): Promise<void>
  view(): MonitorView
  alertsView(): AlertsView
  monitor: Monitor
  /** 价格告警的增删改（和前端的 AlertAction 同一份）。 */
  act(action: AlertAction): AlertResult
  /** 确认一条价格告警的触发：解除它的待处理事件，不再升级。找不到是 false。 */
  ack(id: string): boolean
  rules: Pick<AlertStore, 'addRule' | 'removeRule'>
  silences: Pick<AlertStore, 'addSilence' | 'removeSilence'>
  destinations: Pick<AlertStore, 'addDestination' | 'removeDestination' | 'setEnabled'> & {
    /** 先发测试邮件，发出去了才保存并启用；没发出去回 failed（原因里不带渠道名），什么都不存。 */
    addEmailDestination(input: EmailInput): Promise<TestedSave>
  }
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
  /** 这件事此刻是不是在静默里（静默中的不推，记录里要写明）。 */
  silenced(event: { code: string; subject: string; at: number }): { note: string } | undefined
}

/** 价格告警事件的键：没人确认就按路由的规矩升级；删掉这条告警或清空日志算处理掉。 */
const priceKey = (id: string) => `alert.price:${id}`
const stallKey = (id: string) => `alert.stalled:${id}`
/** 复权因子没取成隔多久当天再取。超时用数据源请求口自己的，从请求真正发出去算。 */
const FACTOR_RETRY_MS = 5 * 60_000
/** 看出行情停了以后再等这么久才通知：时钟一下跳过去（机器睡醒）时，下一笔行情马上就到。 */
const STALL_CONFIRM_MS = 10_000

/** 好几条错过的合成一条说明的事件键；确认其中任何一条、清空日志都算处理掉。 */
const MISSED_KEY = 'alert.missed'
/** 重启、重连以后各品种的 K 线先后补齐，等这么久再一起说（起步值）。 */
const MISSED_WAIT = 3000

/** 价格告警条件的方向：往上的条件算涨、往下的算跌；穿越、通道这类不分方向的不上色。 */
const UP_CONDITIONS = new Set(['above', 'greater', 'up', 'upPct'])
const DOWN_CONDITIONS = new Set(['below', 'less', 'down', 'downPct'])
const toneOf = (condition: string): 'up' | 'down' | undefined =>
  UP_CONDITIONS.has(condition) ? 'up' : DOWN_CONDITIONS.has(condition) ? 'down' : undefined

const venueOf = (symbol: string) => symbol.slice(symbol.lastIndexOf('.') + 1).toUpperCase()

/** 数据源可能另给的两样（同 trading/venues.ts 的 OrderSource、A 股数据源）：带时刻的报价、复权因子。 */
type LotSource = ServedSource & {
  /** 每取到一次就推一次（价没变也推）：靠它知道行情还在不在来。 */
  watchQuotes?: ServedSource['subscribeQuotes']
  orderQuotes?: ServedSource['subscribeQuotes']
  factors?: (symbol: string, signal: AbortSignal) => Promise<readonly AdjustFactor[]>
}

type Subscription = {
  source: string
  stop: () => void
  watch: Watch
  ok: boolean
  /** 最后一次收到行情的时刻、行情里最后成交的时刻（数据源盖的；没盖按收到的时刻），数据源说停牌了没有。 */
  receivedAt?: number
  tradeAt?: number
  halted?: boolean
  /** 上一次判过的价、时刻、成交额：一样的行情再到一次不重复判。 */
  seen?: string
}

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
  const bots = createBotChannels({
    store,
    ...(options.wecomBot ? { link: options.wecomBot } : {}),
    // 长连接的心跳、退避是真定时器，状态里的时刻（几时再试、会话最近一次）也按墙上时钟，不跟范围的时钟（测试里是手动时钟）。
    now: Date.now,
    down: (name, detail) => events.append({ tier: 'notice', code: 'channel.failed', subject: name, detail }),
  })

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
      event.ref === 'panel' ||
      (event.code.startsWith('engine.') && event.code !== 'engine.report' && options.managedEngine?.managed() === true),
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
  // 面板起的引擎没有看护进程，重启与放弃由面板自己记（引擎已经死了，发不出这条）。
  if (options.managedEngine) {
    const stillUp = () => options.managedEngine!.managed()
    const outage = engineOutage(stillUp)
    // 这两条是面板自己记的：这时 managed() 未必为真，路由按 ref 这个记号照样推
    const tell = (notice: { subject: string; detail: string }) =>
      events.append({ tier: 'notice', code: 'engine.restart', ...notice, ref: 'panel' })
    const downtime = options.dataDir
      ? engineDowntime({ file: `${options.dataDir}/engine-alive`, now: clock.now, tell, log, stillUp })
      : undefined
    stops.push(
      options.managedEngine.watch((state) => {
        const told = outage(state)
        if (told) tell({ subject: told.subject, detail: redactReason(told.detail).slice(-300) })
        downtime?.see(state)
      }),
      () => downtime?.stop(), // 走到这里是正常关
    )
  }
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
          detail: `canceled ${result.canceled.length}, cancel requested ${result.requested.length}, kept ${result.kept.length}, failed ${result.failed.length}, ${result.exchangeUnconfirmed ? 'could not confirm with OKX, ' : ''}open positions ${result.positions.length}`,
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

  // ---- 持仓提醒（#3067）按交易所钟点看的几件事 ----
  /** 这一刻算哪个交易日；场所没有交易规则的是 null。 */
  const dayOf = (symbol: string, time: number): string | null => {
    const rules = venueById(venueOf(symbol))?.rules
    return rules ? tradingDayOn(localClock(time, rules.timeZone).date, rules.calendar) : null
  }
  /** 正在连续竞价时是这一段开始的时刻，别的时候（竞价、午休、收市）是 null。 */
  const openSince = (symbol: string, time: number): number | null => {
    const venue = venueOf(symbol)
    const span = sessionOf({ venue, precision: 2, tickSize: 0.01 } as Instrument, time)
    if (span?.phase !== 'continuous') return null
    const { clock: local } = localClock(time, venueById(venue)!.rules!.timeZone)
    const minutes = (text: string) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5))
    return time - (time % 60_000) - (minutes(local) - minutes(span.from)) * 60_000
  }
  const priceLot = (alert: PriceAlert) => !!alert.lot && !alert.lot.ended && alert.condition !== 'date'
  /** 连续竞价里从 from 到现在超过了 STALE_MS（按 K 线判的提醒用的同一个数）；午休、开盘前的空当不算。 */
  const quiet = (symbol: string, from: number) => {
    const open = openSince(symbol, clock.now())
    return open !== null && clock.now() - Math.max(open, from) > STALE_MS
  }
  /** 行情不来了（stalled，没在盯）；还在来、但最后成交是早先的（lasttrade，照常在判）；停牌的都不算。 */
  const quoteFault = (alert: PriceAlert): { code: 'stalled' | 'lasttrade'; since: number } | null => {
    const subscription = watches.get(alert.symbol)
    if (!priceLot(alert) || subscription?.receivedAt === undefined || subscription.halted) return null
    if (quiet(alert.symbol, subscription.receivedAt)) return { code: 'stalled', since: subscription.receivedAt }
    const { tradeAt } = subscription
    return tradeAt !== undefined && quiet(alert.symbol, tradeAt) ? { code: 'lasttrade', since: tradeAt } : null
  }
  /** 一个批次只通知一条：有止损挑止损。 */
  const perLot = (alerts: readonly PriceAlert[]) => [
    ...new Map(
      [...alerts]
        .sort((a, b) => Number(a.lot!.role === 'stop') - Number(b.lot!.role === 'stop'))
        .map((alert) => [`${alert.lot!.account}\n${alert.lot!.trade}`, alert]),
    ).values(),
  ]
  /** 按品种记的停顿：from 是开始盯它的时刻（一直没来过行情时从这里算），seen 是看出停了的时刻，told 是通知过了。 */
  const stalls = new Map<string, { from: number; seen?: number; told?: boolean }>()
  /** 行情停了、或开始盯以后一直没来过，一个品种发一次通知：止损这时没人在看。 */
  const tellStalls = () => {
    const lots = store.prices().alerts.filter((alert) => alert.status === 'active' && priceLot(alert))
    for (const symbol of new Set(lots.map((alert) => alert.symbol))) {
      const stall = stalls.get(symbol) ?? { from: clock.now() }
      stalls.set(symbol, stall)
      const mine = lots.filter((alert) => alert.symbol === symbol)
      const alert = mine.find((item) => item.lot!.role === 'stop') ?? mine[0]!
      const never = watches.get(symbol)?.receivedAt === undefined
      if (stall.told || !(never ? quiet(symbol, stall.from) : quoteFault(alert)?.code === 'stalled')) continue
      stall.seen ??= clock.now()
      if (clock.now() - stall.seen < STALL_CONFIRM_MS) continue
      stall.told = true
      const last = watches.get(symbol)?.watch.last ?? alert.price
      save(recordNotice(store.prices(), alert, 'stalled', clock.now(), last, newId))
    }
  }
  /** 行情又来了：停顿的通知算处理掉。 */
  const heard = (symbol: string, subscription: Subscription) => {
    subscription.receivedAt = clock.now()
    const stall = stalls.get(symbol)
    if (!stall) return
    delete stall.seen
    if (!stall.told) return
    stall.told = false
    for (const alert of store.prices().alerts) if (alert.symbol === symbol) events.resolve(stallKey(alert.id))
  }

  // 除权除息：每个品种每个交易日取一次复权因子，取不成当天再取。取的时候、取不成的时候照常判（行上写查不成）。
  type FactorDay = { day: string; ok: boolean; failed: boolean; pending: AbortController | null; at: number }
  const factorDays = new Map<string, FactorDay>()
  let factorQueue: Promise<void> = Promise.resolve()
  const exRightUnknown = (symbol: string) => {
    const entry = factorDays.get(symbol)
    return !!entry && !entry.ok && entry.failed
  }
  const applyExRight = (symbol: string, today: string, rows: readonly AdjustFactor[]) => {
    const hits = store.prices().alerts.filter((alert) => {
      if (alert.symbol !== symbol || !priceLot(alert)) return false
      return rows.some((row) => {
        const day = new Date(row.time).toISOString().slice(0, 10)
        // 除权日在买入之后、到今天为止，而提醒是在除权日之前设的（除权日当天或之后重设的信用户的）；
        // 除权日起已经响过的（没查成时照常判的）也停下。
        return (
          day > alert.lot!.day &&
          day <= today &&
          dayOf(symbol, alert.createdAt)! < day &&
          (alert.status === 'active' ||
            alert.lot!.retry !== undefined ||
            (alert.status === 'triggered' && dayOf(symbol, alert.triggeredAt!)! >= day))
        )
      })
    })
    if (hits.length === 0) return
    let book = endExRight(store.prices(), new Set(hits.map((alert) => alert.id)))
    const last = watches.get(symbol)?.watch.last
    for (const alert of perLot(hits))
      book = recordNotice(book, alert, 'exRight', clock.now(), last ?? alert.price, newId)
    save(book)
    syncWatches()
  }
  const checkExRight = (symbol: string) => {
    const source = sourceFor(symbol)?.source as LotSource | undefined
    const today = dayOf(symbol, clock.now())
    if (!source?.factors || !today) return
    if (!store.prices().alerts.some((alert) => alert.symbol === symbol && priceLot(alert))) return
    let entry = factorDays.get(symbol)
    if (entry?.day !== today) {
      entry?.pending?.abort()
      entry = { day: today, ok: false, failed: false, pending: null, at: 0 }
      factorDays.set(symbol, entry)
    } else if (entry.ok || entry.pending || clock.now() - entry.at < FACTOR_RETRY_MS) return
    const current = entry
    const asking = new AbortController()
    current.pending = asking
    const { factors } = source
    // 一个取完才发下一个，而且按后台请求发（priority.ts）：图表要的请求插得到中间。
    factorQueue = factorQueue.then(async () => {
      if (asking.signal.aborted) return
      try {
        const rows = await runInBackground(() => factors(symbol, asking.signal))
        if (asking.signal.aborted) return
        Object.assign(current, { ok: true, pending: null })
        applyExRight(symbol, today, rows)
      } catch (error) {
        if (asking.signal.aborted) return
        Object.assign(current, { pending: null, failed: true, at: clock.now() })
        log(`price alert: no adjust factors for ${symbol}`, error)
      }
    })
  }

  const take = (symbol: string, subscription: Subscription, ticks: readonly Tick[], limitDown?: number | null) => {
    if (ticks.length === 0) return
    checkExRight(symbol)
    record(findTriggers(store.prices().alerts, symbol, subscription.watch, ticks), limitDown)
  }

  const record = (fired: { id: string; at: number; last: number }[], limitDown?: number | null) => {
    if (fired.length === 0) return
    let book = recordAlerts(store.prices(), fired, [], newId)
    for (const hit of fired) {
      const alert = book.alerts.find((item) => item.id === hit.id)
      if (alert?.lot?.role !== 'stop') continue
      const day = dayOf(alert.symbol, hit.at)
      const boughtToday = !alert.lot.sameDay && day === alert.lot.day
      if (day && (boughtToday || (!!limitDown && hit.last <= limitDown)))
        book = { ...book, alerts: blockStops(book.alerts, new Set([hit.id]), day) }
    }
    save(book)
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

  const announce = (trigger: AlertTrigger) => {
    const alert = store.prices().alerts.find((item) => item.id === trigger.alert)
    const customTemplate = Boolean(alert?.note && hasAlertPlaceholders(alert.note))
    return events.append({
      tier: 'action',
      code: 'alert.price',
      subject: trigger.symbol,
      key: trigger.notice === 'stalled' ? stallKey(trigger.alert) : priceKey(trigger.alert),
      ref: trigger.id,
      ...(toneOf(trigger.condition) ? { tone: toneOf(trigger.condition) } : {}),
      detail: trigger.notice
        ? lotText(trigger) + LOT_NOTICE_TEXT[trigger.notice]
        : (customTemplate ? '' : lotText(trigger)) +
          noticeText(
            {
              id: trigger.id,
              alert: trigger.alert,
              symbol: trigger.symbol,
              condition: trigger.condition,
              price: trigger.price,
              upper: trigger.upper,
              last: trigger.last,
              at: trigger.at,
              ...(trigger.watch ? { watch: trigger.watch } : {}),
              ...(alert?.note ? { note: alert.note } : {}),
            },
            clock.now(),
          ),
      at: trigger.at,
    })
  }

  // 持仓提醒（#3067）的推送前面写明是哪个批次的哪一条：手机上一眼认得出（推送文字这一版只有中文，同 alerts/webhook.ts 的说明）。
  const LOT_ROLE_TEXT = { target: '止盈', stop: '止损', due: '到期' } as const
  const LOT_NOTICE_TEXT = {
    exRight: '遇到除权除息，提醒价是除权前算的，已停下，请重新设',
    stalled: '行情超过 90 秒没来，现在没在盯',
  } as const
  const lotText = (trigger: AlertTrigger) => {
    const lot = store.prices().alerts.find((alert) => alert.id === trigger.alert)?.lot
    if (!lot) return ''
    const blocked =
      !lot.retry || trigger.notice
        ? ''
        : lot.retry === lot.day && !lot.sameDay
          ? '今天买的，T+1 今天卖不出，下个交易日接着盯。'
          : '已跌停，今天多半卖不出，下个交易日接着盯。'
    return `[持仓提醒·${LOT_ROLE_TEXT[lot.role]}，${lot.day} 买入的批次，成本 ${lot.cost}] ${blocked}`
  }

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
              if (last) {
                monitor.latency(latencyId, Math.max(0, clock.now() - last.time))
                subscription.tradeAt = Math.min(last.time, clock.now())
                heard(symbol, subscription)
              }
              take(
                symbol,
                subscription,
                trades.map((trade) => ({ time: trade.time, price: trade.price })),
              )
            })
          : // watchQuotes 价没变也推：靠它分得清「没动」和「停了」。
            ((
              (found.source as LotSource).watchQuotes ??
              (found.source as LotSource).orderQuotes ??
              found.source.subscribeQuotes
            )?.([symbol], (quotes) => {
              const quote = quotes.get(symbol)
              if (!quote) return
              heard(symbol, subscription)
              subscription.tradeAt = quote.quoteTime ?? clock.now()
              subscription.halted = quote.halted === true
              const seen = `${quote.last}|${quote.quoteTime}|${quote.quoteVolume}`
              if (subscription.seen === seen) return
              subscription.seen = seen
              take(symbol, subscription, [{ time: clock.now(), price: quote.last }], quote.limitDown)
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
      // 卖不出时触发过的止损，到下一个交易日连续竞价时重新盯；重订一次行情，价没动（封在跌停）也拿得到当前价。
      const rearmed = new Set<string>()
      const next = rearmStops(store.prices(), clock.now(), (alert) => {
        const today = dayOf(alert.symbol, clock.now())
        const ready = !!today && today > alert.lot!.retry! && openSince(alert.symbol, clock.now()) !== null
        if (ready) rearmed.add(alert.symbol)
        return ready
      })
      if (rearmed.size > 0) {
        store.setPrices(next)
        for (const symbol of rearmed) {
          watches.get(symbol)?.stop()
          watches.delete(symbol)
        }
      }
      for (const symbol of new Set(
        store
          .prices()
          .alerts.filter(priceLot)
          .map((alert) => alert.symbol),
      ))
        checkExRight(symbol)
      tellStalls()
      // 按 K 线判的：到期之前收的都判完了才算到期，这期间写「等最后一次判定」。
      const expired = dueAlerts(store.prices().alerts, clock.now()).filter((id) => {
        const alert = store.prices().alerts.find((item) => item.id === id)!
        return !isWatched(alert) || bars.done(alert)
      })
      if (expired.length > 0) store.setPrices(recordAlerts(store.prices(), [], expired, newId))
      // 持仓提醒的到期（#3067）：到了提醒的时刻就报，带上这个品种最近一笔的价；服务还没收到过它的价就等第一笔。
      record(
        dueReminders(store.prices().alerts, clock.now()).flatMap((alert) => {
          const last = watches.get(alert.symbol)?.watch.last
          return last ? [{ id: alert.id, at: clock.now(), last }] : []
        }),
      )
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

  let closed = false
  const sendTestEmail = (destination: EmailDestination) => {
    const subject = '[KATANA] 测试邮件：通知渠道连通性测试'
    const lines = [
      '这是一封测试邮件：收到它，说明 KATANAview 能经这个邮箱把告警发给你。',
      `发信服务器 ${destination.host}:${destination.port}（${destination.security === 'ssl' ? 'SSL' : destination.security === 'starttls' ? 'STARTTLS' : '不加密'}）`,
    ]
    const footer = ['来源：KATANAview 本机服务（测试发送）', DISCLAIMER_NOTE]
    const body = lines.map((line) => `<p style="margin:0 0 12px;line-height:1.6">${escapeHtml(line)}</p>`).join('\n')
    return sendEmail(
      destination,
      { subject, text: [...lines, '', '—', ...footer].join('\n'), html: emailHtml(subject, body, footer) },
      options.emailOptions,
    )
  }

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
      const { log } = store.prices()
      const alerts = store
        .prices()
        .alerts.map((alert) => (alert.watch ? { ...alert, watch: { ...alert.watch, seen: null } } : alert))
      const escalated = router
        .escalatedKeys()
        .flatMap((key) => (key.startsWith('alert.price:') ? [key.slice('alert.price:'.length)] : []))
      const active = alerts.filter((alert) => alert.status === 'active')
      // 持仓提醒（#3067）还没收到过价（或只收到 0）就是没在判，照实说，不当成没触发。
      const noPrice = (alert: PriceAlert) => {
        const watch = watches.get(alert.symbol)
        return alert.lot !== undefined && watch?.ok === true && !((watch.watch.last ?? 0) > 0)
      }
      const faults = Object.fromEntries(
        active.flatMap((alert): [string, WatchFault][] => {
          const quoted = quoteFault(alert)
          const exRight = priceLot(alert) && exRightUnknown(alert.symbol) ? { code: 'noexright' as const } : null
          const fault = alert.watch
            ? bars.fault(alert)
            : noPrice(alert)
              ? { code: 'noprice' as const }
              : quoted?.code === 'stalled'
                ? quoted
                : (exRight ?? quoted)
          return fault ? [[alert.id, fault]] : []
        }),
      )
      const unjudged = active
        .filter((alert) =>
          alert.watch
            ? unwatched(faults[alert.id])
            : !watches.get(alert.symbol)?.ok || noPrice(alert) || faults[alert.id]?.code === 'stalled',
        )
        .map((alert) => alert.id)
      const rev = createHash('sha1')
        .update(JSON.stringify({ alerts, log, escalated, unjudged, faults }))
        .digest('hex')
        .slice(0, 16)
      return { rev, at: clock.now(), alerts, log, escalated, unjudged, faults }
    },
    act(action) {
      const before = store.prices()
      const outcome = applyAlertAction(before, action, clock.now(), newId)
      // 建（或恢复）一条服务没有行情源可盯的告警：照实回答，不建成一条永远不触发的告警。
      if (outcome.result.ok && (action.type === 'create' || action.type === 'resume' || action.type === 'setLot')) {
        const symbol =
          action.type === 'create' || action.type === 'setLot'
            ? action.symbol
            : outcome.book.alerts.find((item) => item.id === action.id)?.symbol
        if (symbol !== undefined && !infoFor(symbol)) return { ok: false, message: NO_SOURCE }
      }
      if (outcome.book !== store.prices()) store.setPrices(outcome.book)
      const settle = (id: string) => {
        events.resolve(priceKey(id))
        events.resolve(stallKey(id))
      }
      if (action.type === 'delete') settle(action.id)
      if (action.type === 'clearLog') events.resolve(MISSED_KEY)
      // 持仓提醒整组换掉、批次卖完停下的：它们待处理的触发事件算处理掉，不再升级。
      if (action.type === 'setLot' || action.type === 'endLots')
        // 只清这次动到的：整组换掉（旧的没了）、这次才停下的。别的批次早先停下的通知（除权除息）留着。
        for (const alert of before.alerts) {
          const after = outcome.book.alerts.find((item) => item.id === alert.id)
          if (!after || (after.lot?.ended && !alert.lot?.ended)) settle(alert.id)
        }
      if (action.type === 'clearLog')
        for (const event of events.list()) if (event.code === 'alert.price' && event.key) events.resolve(event.key)
      syncWatches()
      return outcome.result
    },
    ack: (id) => {
      const late = events.open(MISSED_KEY) && store.prices().log.some((item) => item.alert === id && item.watch?.missed)
      if (late) events.resolve(MISSED_KEY)
      return events.resolve(priceKey(id)) + events.resolve(stallKey(id)) > 0 || late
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
      async addEmailDestination(input) {
        const prepared = store.prepareEmail(input)
        if ('error' in prepared) return prepared
        const tested = await sendTestEmail(prepared.mail)
        if (!tested.ok) return testFailed(tested, prepared.mail.name)
        // 测试期间服务停了：不落盘。
        if (closed) return { error: 'closed' }
        return store.addEmailDestination(input)
      },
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
      if (destination.preset === 'email') return sendTestEmail(destination)
      return sendWebhookText(
        destination,
        '[测试] KATANA 通知渠道连通性测试',
        { code: 'channel.test', at: clock.now() },
        options.sendOptions,
      )
    },
    telegramChats: (token) => findTelegramChats(token, options.sendOptions?.fetch),
    // 退出前直接发（不走 10 秒合并窗口），最多等 3 秒。
    async engineClosing(closing) {
      // 桌面只给服务 5 秒（service-supervisor 的 KILL_AFTER_MS），留出原有的 3 秒投递时间。
      let timer: NodeJS.Timeout | undefined
      router.flush()
      const result = await Promise.race([
        closing,
        new Promise<EngineStop>((done) => (timer = setTimeout(() => done('unknown'), 2000))),
      ])
      clearTimeout(timer)
      // 停引擎的这两秒里又来的也别丢
      router.flush()
      router.sendNow({
        id: 'engine.closing',
        at: clock.now(),
        tier: 'notice',
        code: 'engine.report',
        subject:
          result === 'stopped' ? '引擎随面板停了' : result === 'worker' ? '工作进程仍在运行' : '状态不明，请核对',
        detail:
          result === 'stopped'
            ? '策略不再运行，已挂在交易所的止损还在。'
            : '面板正在关闭，策略可能仍在交易，请核对引擎和仓位。',
        needsAction: false,
        resolvedAt: null,
      })
      await Promise.race([router.settled(), new Promise((done) => (timer = setTimeout(done, 3000)))])
      clearTimeout(timer)
    },
    reports: {
      list: () => store.destinations(),
      updown: () => store.updown(),
      push: (message) => router.push(message),
      silenced: (event) => router.silenced(event),
    },
    async settled() {
      await bars.settled()
      await router.settled()
    },
    close() {
      closed = true
      for (const stop of stops.splice(0)) stop()
      for (const subscription of watches.values()) subscription.stop()
      watches.clear()
      bars.close()
      cancelMissed?.()
      void ownScripts?.close()
      router.close()
      bots.close()
      monitor.close()
    },
  }
}
