// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 推送正文这一版只有中文（同 webhook.ts 的说明：服务端还没有界面语言的偏好可读） */
// 通知路由（#1991 M1）：事件进来，决定进不进通知中心、推不推手机、合并不合并、静默不静默、要不要升级。
// 照 Grafana Alerting 的通知策略（grafana.com/docs/grafana/latest/alerting/fundamentals/notifications/，2026-11-15 读）：
// - 分组：同类的事件攒在一组里发一条（group_wait）；这里「同类」是同一个事件码（link.down、alert.price……）。
// - 静默（Silences）：一段时间内匹配的事件不推送，但照样记录；定时静音（Mute timings）这一版没做，列在 PR 的「没做」里。
// - 重复通知（repeat_interval）：要人处理的事一直没解除，隔一段时间再推一次，标「升级」。
// 约定（能力地图 3.5）：三级里只有 action 推送；action 与 notice 都进通知中心（收件箱，来源 alerts），record 只留在事件流。
// 渠道互相隔离：一个渠道失败，写明原因，别的渠道照发（#733 第 4 条）。

import type { InboxInput } from '../inbox/store.ts'
import type { MonitorEvent } from '../monitor/events.ts'
import { sendEmail, type EmailDestination, type EmailSendOptions } from './email.ts'
import { DEFAULT_UPDOWN, eventEmail, type EmailMessage, type UpDown } from './email-message.ts'
import { eventMarkdown } from './wecom-bot-message.ts'
import type { WecomBotDestination } from './wecom-bot.ts'
import {
  sendWebhookBody,
  sendWebhookText,
  type SendOptions,
  type SendResult,
  type WebhookDestination,
} from './webhook.ts'

/** 同类事件合并的窗口：验收写的是 10 秒（#1991）；这个数是否合适待定（#1996）。 */
export const GROUP_WAIT_MS = 10_000
/** 要人处理的事多久没解除就再推一次：起步值，待定，没有实测（#1996）。 */
export const ESCALATE_AFTER_MS = 15 * 60_000
/** 最近的投递记录留多少条。 */
export const MAX_DELIVERIES = 100

/** 一个通知渠道：Webhook 的各家预设，邮件（preset 为 email，#3089），或企业微信智能机器人（preset 为 wecom-bot，#3104）。 */
export type ChannelDestination = WebhookDestination | EmailDestination | WecomBotDestination
export type Destination = ChannelDestination & { id: string; enabled: boolean }

/**
 * 智能机器人渠道怎么发（#3104）：机器人的长连接在监控服务里（一个渠道一条），路由只把 markdown 交出去。
 * 没给（测试、没有长连接的场合）就当发不出去。
 */
export type BotSender = (destination: WecomBotDestination & { id: string }, content: string) => Promise<SendResult>

/** 点名发送给智能机器人的请求体：markdown 一段（report-message.ts 的 wecom-bot 排版）。 */
const markdownContent = (body: object): string | null => {
  const markdown = (body as { markdown?: { content?: unknown } }).markdown
  return typeof markdown?.content === 'string' ? markdown.content : null
}

/** 点名发送给邮件渠道的请求体就是一封排好的信（主题、纯文本、HTML）。 */
const isEmailMessage = (body: object): body is EmailMessage =>
  typeof (body as EmailMessage).subject === 'string' &&
  typeof (body as EmailMessage).text === 'string' &&
  typeof (body as EmailMessage).html === 'string'

/** 按渠道发一个排好的请求体：邮件走 SMTP，智能机器人走长连接，别的走 Webhook。 */
export function sendChannelBody(
  destination: ChannelDestination & { id?: string },
  body: object,
  options: { webhook?: SendOptions; email?: EmailSendOptions; bot?: BotSender } = {},
): Promise<SendResult> {
  if (destination.preset === 'wecom-bot') {
    const content = markdownContent(body)
    if (content === null)
      return Promise.resolve({ ok: false, attempts: 0, reason: `${destination.name}：消息内容没排好` })
    if (!options.bot || destination.id === undefined)
      return Promise.resolve({ ok: false, attempts: 0, reason: `${destination.name}：机器人没连上` })
    return options.bot({ ...destination, id: destination.id }, content)
  }
  if (destination.preset === 'email') {
    if (!isEmailMessage(body))
      return Promise.resolve({ ok: false, attempts: 0, reason: `${destination.name}：邮件内容没排好` })
    return sendEmail(destination, body, options.email)
  }
  return sendWebhookBody(destination, body, options.webhook)
}

/** 一段静默：[from, to) 内匹配的事件不推送。code、subject 不写是不限。 */
export type Silence = { id: string; from: number; to: number; code?: string; subject?: string; note: string }

export type Delivery = {
  at: number
  destination: string
  ok: boolean
  /** 失败原因（不含 URL）。 */
  reason?: string
  code: string
  /** 这一条合并了几个事件。 */
  count: number
  /** 是升级的重复通知。 */
  escalated: boolean
  /** 这条通知涉及的事件编号（`MonitorEvent.ref`），界面据此把触发记录和投递结果对上。 */
  refs: string[]
}

const TITLES: Record<string, string> = {
  'link.down': '连接断线',
  'link.up': '连接恢复',
  'instance.error': '实例报错',
  'instance.error.report': '实例报了一条错误',
  'instance.riskPaused': '实例回撤到线，只许减仓',
  'instance.unsynced': '实例仓位未同步',
  'instance.state': '实例状态变了',
  'alert.price': '提醒触发',
  'alert.missed': '错过的提醒',
  'alert.unwatched': '提醒没在监控',
  'alert.watching': '提醒恢复监控',
  'alert.health': '监控告警',
  'estop.done': '急停已执行',
  'engine.fill': '成交',
  'engine.stop': '止损触发',
  'engine.restart': '引擎看护提醒',
  'engine.alert': '引擎告警',
  'engine.report': '引擎通知',
  'channel.failed': '通知渠道发送失败',
  'task.report': '任务报告',
}
export const eventTitle = (code: string) => TITLES[code] ?? code

/** 只说一次的：断了多久都不再升级，好了另有一条。 */
const ONCE = new Set(['alert.unwatched', 'alert.watching'])

const TIER_LABEL = { action: '需要处理', notice: '请知悉', record: '记录' } as const

export function eventText(events: readonly MonitorEvent[], escalated = false): string {
  const first = events[0]!
  const head = `[${TIER_LABEL[first.tier]}${escalated ? '·升级' : ''}] ${eventTitle(first.code)}`
  if (events.length === 1) return `${head}：${first.subject} ${first.detail}`.trim()
  if (first.code === 'engine.fill') {
    const latest = events.at(-1)!
    return `${head}：这段时间成交 ${events.length} 笔，最近一笔：${latest.subject} ${latest.detail}`.trim()
  }
  const subjects = [...new Set(events.map((event) => event.subject))]
  const shown = subjects.slice(0, 5).join('、') + (subjects.length > 5 ? ` 等 ${subjects.length} 个` : '')
  const last = events.at(-1)!
  return `${head}：同类事件 ${events.length} 次（${shown}），最近一次：${last.detail}`.trim()
}

/**
 * 点名发给几个渠道的一条（#2774 任务报告推送）：不分组、不升级，每个渠道一份排好的请求体；静默、渠道隔离、重试、投递记录同上。
 * ignoreSilence：人当场点的「推送」「测试发送」不看静默（静默管的是没人看着时的推送）。
 */
export type DirectMessage = {
  code: string
  subject: string
  at: number
  refs: string[]
  targets: readonly string[]
  body: (destination: Destination) => object
  ignoreSilence?: boolean
}

/** 点名发送里每个渠道的结果；reason 不含 URL。 */
export type DirectOutcome = {
  destination: string
  name: string
  status: 'sent' | 'failed' | 'silenced' | 'missing' | 'disabled'
  reason?: string
  /** 失败时一共试了几次（webhook.ts 的 SendResult.attempts）。 */
  attempts?: number
  at: number
}

export type Router = {
  /** 点名发给几个渠道（任务报告推送）；每个渠道一个结果，不抛错。 */
  push(message: DirectMessage): Promise<DirectOutcome[]>
  /** 这件事此刻落在哪条静默里（点名推送前先问，记录里好写明没推）。 */
  silenced(event: Pick<MonitorEvent, 'code' | 'subject' | 'at'>): Silence | undefined
  /** 一个事件来了（订阅事件流时调）。 */
  handle(event: MonitorEvent): void
  /** 服务退出前立即投递，跳过分组等待；静默期里照样不发。 */
  sendNow(event: MonitorEvent): void
  /** 服务退出前把还在等合并的几组现在就发掉。 */
  flush(): void
  /** 定时调（每几秒一次）：升级没解除的。 */
  tick(): void
  escalatedKeys(): string[]
  deliveries(): Delivery[]
  /** 等当前在飞的发送都完（测试用）。 */
  settled(): Promise<void>
  close(): void
}

export type RouterOptions = {
  now: () => number
  /** 起一个一次性的定时器；返回取消函数。 */
  after: (ms: number, run: () => void) => () => void
  destinations: () => readonly Destination[]
  silences: () => readonly Silence[]
  publish: (input: InboxInput) => void
  /** 这个事件的状况还没解除吗（升级前问）。 */
  isOpen: (key: string) => boolean
  /** 这个事件只发给哪几个渠道（渠道 id，监控规则里选的）；返回 undefined 是所有开着的渠道。 */
  routeOf?: (event: MonitorEvent) => readonly string[] | undefined
  /** notice 级里哪些也要推手机（引擎的成交、止损等）；不给就只推 action。 */
  pushes?: (event: MonitorEvent) => boolean
  send?: (
    destination: ChannelDestination & { id?: string },
    text: string,
    data: Record<string, unknown>,
  ) => Promise<SendResult>
  /** 点名发送用：发一个排好的请求体；默认 sendChannelBody（邮件走 SMTP，别的走 Webhook）。 */
  sendBody?: (destination: ChannelDestination & { id?: string }, body: object) => Promise<SendResult>
  sendOptions?: SendOptions
  emailOptions?: EmailSendOptions
  /** 智能机器人渠道经长连接发（#3104）；不给就发不出去。 */
  bot?: BotSender
  /** 邮件里的涨跌色跟哪种约定（用户在外观设置里选的，页面同步给服务）；默认绿涨红跌，同前端的默认。 */
  updown?: () => UpDown
  /** 渠道发送失败了，告诉事件流（notice 级，只进通知中心，不再推）。 */
  failed: (destination: string, reason: string) => void
  groupWaitMs?: number
  escalateAfterMs?: number
}

/** 路由给渠道的附带字段（通用 JSON 预设原样带上，邮件按它排版：email-message.ts 的 EventEmailInput）。 */
type EventEmailData = Parameters<typeof eventEmail>[0] & {
  tier: MonitorEvent['tier']
  needsAction: boolean
  subject: string
  detail: string
  at: number
}

type Group = { code: string; route: readonly string[] | undefined; events: MonitorEvent[]; cancel: () => void }

/** 成交两条推送之间至少隔多久：做市成交很密，10 秒一条手机没法用。依据：协调会话定的起始值。第一条照常马上发。 */
export const FILL_WINDOW_MS = 5 * 60_000

export function createRouter(options: RouterOptions): Router {
  const groupWait = options.groupWaitMs ?? GROUP_WAIT_MS
  const escalateAfter = options.escalateAfterMs ?? ESCALATE_AFTER_MS
  const updown = options.updown ?? (() => DEFAULT_UPDOWN)
  const send =
    options.send ??
    ((destination, text, data) =>
      destination.preset === 'email'
        ? sendEmail(destination, eventEmail(data as unknown as EventEmailData, updown()), options.emailOptions)
        : destination.preset === 'wecom-bot'
          ? sendChannelBody(
              destination,
              { msgtype: 'markdown', markdown: { content: eventMarkdown(data as unknown as EventEmailData) } },
              options.bot ? { bot: options.bot } : {},
            )
          : sendWebhookText(destination, text, data, options.sendOptions))
  const sendBody =
    options.sendBody ??
    ((destination, body) =>
      sendChannelBody(destination, body, {
        webhook: options.sendOptions,
        email: options.emailOptions,
        ...(options.bot ? { bot: options.bot } : {}),
      }))
  const groups = new Map<string, Group>()
  /** 上一条成交推送发出的时刻。 */
  let fillSentAt = Number.NEGATIVE_INFINITY
  /** 推送过、带键的 action 事件：到点还没解除就升级。 */
  const watching = new Map<string, { event: MonitorEvent; notifiedAt: number; escalated: boolean }>()
  const log: Delivery[] = []
  const inflight = new Set<Promise<void>>()

  /** `at` 是判断静默的时刻：新事件用它发生的时刻，升级用现在（推送后才加的静默也要管住升级）。 */
  const silenced = (event: Pick<MonitorEvent, 'code' | 'subject' | 'at'>, at: number = event.at): Silence | undefined =>
    options
      .silences()
      .find(
        (silence) =>
          silence.from <= at &&
          at < silence.to &&
          (silence.code === undefined || silence.code === event.code) &&
          (silence.subject === undefined || silence.subject === event.subject),
      )

  const deliver = (events: readonly MonitorEvent[], escalated: boolean, route?: readonly string[]) => {
    const targets = options
      .destinations()
      .filter((destination) => destination.enabled && (route === undefined || route.includes(destination.id)))
    const first = events[0]!
    const text = eventText(events, escalated)
    const data: EventEmailData = {
      text,
      title: `${eventTitle(first.code)}${escalated ? '（升级）' : ''}`,
      code: first.code,
      tier: first.tier,
      needsAction: first.needsAction,
      subject: first.subject,
      detail: first.detail,
      at: first.at,
      count: events.length,
      escalated,
      events: events.slice(0, 20).map((event) => ({
        subject: event.subject,
        detail: event.detail,
        at: event.at,
        ...(event.tone ? { tone: event.tone } : {}),
      })),
    }
    // 各渠道并发、互不等待：一个慢或失败的不拖别的。
    for (const destination of targets) {
      const run = send(destination, text, data as unknown as Record<string, unknown>)
        .catch((error: unknown): SendResult => ({
          ok: false,
          attempts: 0,
          reason: `${destination.name}：${error instanceof Error ? error.name : 'error'}`,
        }))
        .then((result) => {
          log.unshift({
            at: options.now(),
            destination: destination.name,
            ok: result.ok,
            ...(result.ok ? {} : { reason: result.reason }),
            code: first.code,
            count: events.length,
            escalated,
            refs: events.flatMap((event) => (event.ref ? [event.ref] : [])),
          })
          log.length = Math.min(log.length, MAX_DELIVERIES)
          if (!result.ok) options.failed(destination.name, result.reason)
        })
      inflight.add(run)
      void run.finally(() => inflight.delete(run))
    }
  }

  const flush = (key: string) => {
    const group = groups.get(key)
    if (!group) return
    groups.delete(key)
    deliver(group.events, false, group.route)
    const at = options.now()
    if (group.code === 'engine.fill') fillSentAt = at
    for (const event of group.events)
      if (event.key && !ONCE.has(event.code)) watching.set(event.key, { event, notifiedAt: at, escalated: false })
  }

  const record = (delivery: Delivery) => {
    log.unshift(delivery)
    log.length = Math.min(log.length, MAX_DELIVERIES)
  }

  return {
    silenced: (event) => silenced(event),
    push(message) {
      const all = options.destinations()
      const quiet = message.ignoreSilence ? undefined : silenced(message)
      const work = message.targets.map(async (id): Promise<DirectOutcome> => {
        const destination = all.find((item) => item.id === id)
        const at = options.now()
        if (!destination) return { destination: id, name: id, status: 'missing', reason: '渠道已删除或地址读不出', at }
        const base = { destination: id, name: destination.name }
        if (!destination.enabled) return { ...base, status: 'disabled', reason: '渠道已停用', at }
        if (quiet) return { ...base, status: 'silenced', reason: `静默中（${quiet.note || '无备注'}）`, at }
        let result: SendResult
        try {
          result = await sendBody(destination, message.body(destination))
        } catch (error) {
          result = {
            ok: false,
            attempts: 0,
            reason: `${destination.name}：${error instanceof Error ? error.message : 'error'}`,
          }
        }
        record({
          at: options.now(),
          destination: destination.name,
          ok: result.ok,
          ...(result.ok ? {} : { reason: result.reason }),
          code: message.code,
          count: 1,
          escalated: false,
          refs: message.refs,
        })
        if (!result.ok) options.failed(destination.name, result.reason)
        return result.ok
          ? { ...base, status: 'sent', at: options.now() }
          : { ...base, status: 'failed', reason: result.reason, attempts: result.attempts, at: options.now() }
      })
      const run = Promise.all(work)
      const done = run.then(() => {})
      inflight.add(done)
      void done.finally(() => inflight.delete(done))
      return run
    },
    sendNow(event) {
      if (!silenced(event)) deliver([event], false)
    },
    flush() {
      for (const [key, group] of groups) {
        group.cancel()
        flush(key)
      }
    },
    handle(event) {
      if (event.tier === 'record') return
      const pushed = event.tier === 'action' || options.pushes?.(event) === true
      const quiet = pushed ? silenced(event) : undefined
      const status = !pushed
        ? '只记录，不推送'
        : quiet
          ? `静默中，没有推送（${quiet.note || '无备注'}）`
          : `将推送（同类事件 ${groupWait / 1000} 秒内合并成一条）`
      const subject = event.subject.trim()
      const facts =
        subject && (event.code === 'alert.price' || (event.code === 'alert.missed' && !/\u3001/.test(subject)))
          ? { kind: event.code, subject }
          : undefined
      options.publish({
        source: 'alerts',
        title: `${eventTitle(event.code)}：${event.subject}`,
        body: [
          `**${eventTitle(event.code)}**（${TIER_LABEL[event.tier]}）`,
          '',
          `- 对象：${event.subject}`,
          `- 详情：${event.detail || '—'}`,
          `- 时间：${new Date(event.at).toISOString()}`,
          `- 推送：${status}`,
        ].join('\n'),
        key: event.id,
        ts: event.at,
        ...(facts ? { facts } : {}),
      })
      if (!pushed || quiet) return
      // 同一个事件码、同一批渠道的合并成一条；规则选了不同渠道的各发各的。
      const route = options.routeOf?.(event)
      const groupKey = route === undefined ? event.code : `${event.code}|${[...route].sort().join(',')}`
      const existing = groups.get(groupKey)
      if (existing) {
        existing.events.push(event)
        return
      }
      const group: Group = { code: event.code, route, events: [event], cancel: () => {} }
      // 只有成交另排：离上一条不到 FILL_WINDOW_MS 就攒到那时一起发；止损、告警各自的组照旧
      const wait =
        event.code === 'engine.fill' ? Math.max(groupWait, fillSentAt + FILL_WINDOW_MS - options.now()) : groupWait
      group.cancel = options.after(wait, () => flush(groupKey))
      groups.set(groupKey, group)
    },
    tick() {
      const now = options.now()
      for (const [key, item] of watching) {
        if (!options.isOpen(key)) {
          watching.delete(key)
          continue
        }
        if (now - item.notifiedAt < escalateAfter) continue
        // 升级也是推送：静默期里不发，也不记成已升级；静默过了还没解除，下一轮再发。
        if (silenced(item.event, now)) continue
        item.notifiedAt = now
        item.escalated = true
        deliver([item.event], true, options.routeOf?.(item.event))
      }
    },
    /** 推送后超时没人确认、已发过升级通知的事件键。 */
    escalatedKeys: (): string[] =>
      [...watching].filter(([key, item]) => item.escalated && options.isOpen(key)).map(([key]) => key),
    deliveries: () => [...log],
    async settled() {
      while (inflight.size > 0) await Promise.allSettled(inflight)
    },
    close() {
      for (const group of groups.values()) group.cancel()
      groups.clear()
      watching.clear()
    },
  }
}
