// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 推送正文这一版只有中文（同 webhook.ts 的说明：服务端还没有界面语言的偏好可读） */
// 通知路由（#1991 M1）：事件进来，决定进不进通知中心、推不推手机、合并不合并、静默不静默、要不要升级。
// 照 Grafana Alerting 的通知策略（grafana.com/docs/grafana/latest/alerting/fundamentals/notifications/，2026-11-15 读）：
// - 分组：同类的事件攒在一组里发一条（group_wait）；这里「同类」是同一个事件码（link.down、alert.price……）且推往同一批渠道（告警可以只勾几个渠道）。
// - 静默（Silences）：一段时间内匹配的事件不推送，但照样记录；定时静音（Mute timings）这一版没做，列在 PR 的「没做」里。
// - 重复通知（repeat_interval）：要人处理的事一直没解除，隔一段时间再推一次，标「升级」。
// 约定（能力地图 3.5）：三级里只有 action 推送；action 与 notice 都进通知中心（收件箱，来源 alerts），record 只留在事件流。
// 渠道互相隔离：一个渠道失败，写明原因，别的渠道照发（#733 第 4 条）。

import type { InboxInput } from '../inbox/store.ts'
import type { MonitorEvent } from '../monitor/events.ts'
import { sendEmailText, type EmailDestination, type EmailOptions } from './email.ts'
import { sendWebhookText, type SendOptions, type SendResult, type WebhookDestination } from './webhook.ts'

/** 同类事件合并的窗口：验收写的是 10 秒（#1991）；这个数是否合适待定（#1996）。 */
export const GROUP_WAIT_MS = 10_000
/** 要人处理的事多久没解除就再推一次：起步值，待定，没有实测（#1996）。 */
export const ESCALATE_AFTER_MS = 15 * 60_000
/** 最近的投递记录留多少条。 */
export const MAX_DELIVERIES = 100

/** 渠道：Webhook（预设带地址）或邮件（SMTP，密码在里面，只在发送时用，不进日志与界面）。 */
export type Destination =
  | (WebhookDestination & { id: string; enabled: boolean })
  | (EmailDestination & { id: string; enabled: boolean; preset: 'email' })

/** 给一个渠道发一句话：邮件的主题用事件的标题与对象，别的预设发正文。失败语义同 sendWebhookText（只返回原因，不抛）。 */
export function sendToDestination(
  destination: Destination,
  text: string,
  data: Record<string, unknown>,
  options: { webhook?: SendOptions; email?: EmailOptions } = {},
): Promise<SendResult> {
  if (destination.preset === 'email') {
    const code = typeof data.code === 'string' ? data.code : ''
    const subject = typeof data.subject === 'string' && data.subject !== '' ? `：${data.subject}` : ''
    return sendEmailText(destination, `${code ? eventTitle(code) : 'KATANA 通知'}${subject}`, text, options.email)
  }
  return sendWebhookText(destination, text, data, options.webhook)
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
  'instance.riskPaused': '实例回撤到线，已被暂停',
  'instance.unsynced': '实例仓位未同步',
  'instance.state': '实例状态变了',
  'alert.price': '价格告警',
  'alert.health': '监控告警',
  'alert.ashare': 'A 股监控',
  'alert.script': '告警的指标脚本跑不出来',
  'estop.done': '急停已执行',
  'channel.failed': '通知渠道发送失败',
  'channel.test': '通知渠道测试',
}
export const eventTitle = (code: string) => TITLES[code] ?? code

const TIER_LABEL = { action: '需要处理', notice: '请知悉', record: '记录' } as const

export function eventText(events: readonly MonitorEvent[], escalated = false): string {
  const first = events[0]!
  const head = `[${TIER_LABEL[first.tier]}${escalated ? '·升级' : ''}] ${eventTitle(first.code)}`
  if (events.length === 1) return `${head}：${first.subject} ${first.detail}`.trim()
  const subjects = [...new Set(events.map((event) => event.subject))]
  const shown = subjects.slice(0, 5).join('、') + (subjects.length > 5 ? ` 等 ${subjects.length} 个` : '')
  const last = events.at(-1)!
  return `${head}：同类事件 ${events.length} 次（${shown}），最近一次：${last.detail}`.trim()
}

export type Router = {
  /** 一个事件来了（订阅事件流时调）。 */
  handle(event: MonitorEvent): void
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
  send?: (destination: Destination, text: string, data: Record<string, unknown>) => Promise<SendResult>
  sendOptions?: SendOptions
  emailOptions?: EmailOptions
  /** 渠道发送失败了，告诉事件流（notice 级，只进通知中心，不再推）。 */
  failed: (destination: string, reason: string) => void
  groupWaitMs?: number
  escalateAfterMs?: number
}

type Group = { code: string; events: MonitorEvent[]; cancel: () => void }

export function createRouter(options: RouterOptions): Router {
  const groupWait = options.groupWaitMs ?? GROUP_WAIT_MS
  const escalateAfter = options.escalateAfterMs ?? ESCALATE_AFTER_MS
  const send =
    options.send ??
    ((destination, text, data) =>
      sendToDestination(destination, text, data, {
        ...(options.sendOptions ? { webhook: options.sendOptions } : {}),
        ...(options.emailOptions ? { email: options.emailOptions } : {}),
      }))
  const groups = new Map<string, Group>()
  /** 推送过、带键的 action 事件：到点还没解除就升级。 */
  const watching = new Map<string, { event: MonitorEvent; notifiedAt: number; escalated: boolean }>()
  const log: Delivery[] = []
  const inflight = new Set<Promise<void>>()

  /** `at` 是判断静默的时刻：新事件用它发生的时刻，升级用现在（推送后才加的静默也要管住升级）。 */
  const silenced = (event: MonitorEvent, at: number = event.at): Silence | undefined =>
    options
      .silences()
      .find(
        (silence) =>
          silence.from <= at &&
          at < silence.to &&
          (silence.code === undefined || silence.code === event.code) &&
          (silence.subject === undefined || silence.subject === event.subject),
      )

  const deliver = (events: readonly MonitorEvent[], escalated: boolean) => {
    const first = events[0]!
    const only = first.to
    const targets = options
      .destinations()
      .filter((destination) => destination.enabled && (only === undefined || only.includes(destination.id)))
    const text = eventText(events, escalated)
    const data = {
      code: first.code,
      tier: first.tier,
      needsAction: first.needsAction,
      subject: first.subject,
      detail: first.detail,
      at: first.at,
      count: events.length,
      escalated,
      events: events.slice(0, 20).map((event) => ({ subject: event.subject, detail: event.detail, at: event.at })),
    }
    // 各渠道并发、互不等待：一个慢或失败的不拖别的。
    for (const destination of targets) {
      const run = send(destination, text, data)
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
    deliver(group.events, false)
    const at = options.now()
    for (const event of group.events)
      if (event.key) watching.set(event.key, { event, notifiedAt: at, escalated: false })
  }

  return {
    handle(event) {
      if (event.tier === 'record') return
      // 推不推：action 都推；notice 只有自己点了渠道（to 非空）才推，不点的只进通知中心（A 股监控规则的普通、警告级别就是这样，#2169）。
      const pushes = event.tier === 'action' || (event.to?.length ?? 0) > 0
      const quiet = pushes ? silenced(event) : undefined
      // to 是空数组：告警一个渠道都没勾，推不出去；不进分组也不进升级观察（否则升级会对着零个渠道一直「升」）。
      const nowhere = event.tier === 'action' && event.to?.length === 0
      const status = !pushes
        ? '只记录，不推送'
        : quiet
          ? `静默中，没有推送（${quiet.note || '无备注'}）`
          : nowhere
            ? '没有勾推送渠道，没有推送'
            : `将推送（同类事件 ${groupWait / 1000} 秒内合并成一条）`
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
      })
      if (!pushes || quiet || nowhere) return
      // 价格告警各推各的、各带自己的消息（照 TradingView 每条告警一条通知）：分组键带上告警的键；同一条告警窗口内连着触发仍合并。
      // A 股监控的命中各带各的票与数（合成一条的已经在判定里合了），不在这里再合：合了只剩最后一条的话。
      const own = event.code === 'alert.price' ? (event.key ?? '') : event.code === 'alert.ashare' ? event.id : ''
      const groupKey = `${event.code}\u0000${own}\u0000${[...(event.to ?? [])].sort().join(',')}\u0000${event.to === undefined ? 'all' : 'only'}`
      const existing = groups.get(groupKey)
      if (existing) {
        existing.events.push(event)
        return
      }
      const group: Group = { code: event.code, events: [event], cancel: () => {} }
      group.cancel = options.after(groupWait, () => flush(groupKey))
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
        deliver([item.event], true)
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
