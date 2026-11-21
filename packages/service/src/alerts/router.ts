// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 推送正文这一版只有中文（同 webhook.ts 的说明：服务端还没有界面语言的偏好可读） */
// 通知路由（#1991 M1）：事件进来，决定进不进通知中心、推不推手机、合并不合并、静默不静默、要不要升级。
// 照 Grafana Alerting 的通知策略（grafana.com/docs/grafana/latest/alerting/fundamentals/notifications/，2026-11-15 读）：
// - 分组：同类的事件攒在一组里发一条（group_wait）；这里「同类」是同一个事件码（link.down、alert.price……）。
// - 静默（Silences）：一段时间内匹配的事件不推送，但照样记录；定时静音（Mute timings）这一版没做，列在 PR 的「没做」里。
// - 重复通知（repeat_interval）：要人处理的事一直没解除，隔一段时间再推一次，标「升级」。
// 约定（能力地图 3.5）：action 与 notice 都进通知中心（收件箱，来源 alerts），record 只留在事件流。
// 推不推由注意力路由定（决策记录 0057、#2209）：先过静默（静默高于一切，安全类也一样），没被静默的交给 @katanaview/attention 的 decide
// 按敞口、用户此刻在干什么、这一小时已打断几次选渠道；选了「打断」才走下面的分组 → 推送 → 升级，别的渠道只进收件箱。
// 以前是「只有 action 推送」，现在 notice 算出来是打断也推。
// 渠道互相隔离：一个渠道失败，写明原因，别的渠道照发（#733 第 4 条）。

import {
  isSafety,
  isUserRule,
  logRow,
  decide,
  observeInterrupt,
  stepBudget,
  type AttentionContext,
  type AttentionEvent,
  type Channel,
  type Reason,
} from '@katanaview/attention'
import type { AttentionStore } from '../attention/store.ts'
import type { InboxInput } from '../inbox/store.ts'
import type { MonitorEvent } from '../monitor/events.ts'
import { sendWebhookText, type SendOptions, type SendResult, type WebhookDestination } from './webhook.ts'

/** 同类事件合并的窗口：验收写的是 10 秒（#1991）；这个数是否合适待定（#1996）。 */
export const GROUP_WAIT_MS = 10_000
/** 要人处理的事多久没解除就再推一次：起步值，待定，没有实测（#1996）。 */
export const ESCALATE_AFTER_MS = 15 * 60_000
/** 最近的投递记录留多少条。 */
export const MAX_DELIVERIES = 100

export type Destination = WebhookDestination & { id: string; enabled: boolean }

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
  'estop.done': '急停已执行',
  'channel.failed': '通知渠道发送失败',
}
export const eventTitle = (code: string) => TITLES[code] ?? code

const TIER_LABEL = { action: '需要处理', notice: '请知悉', record: '记录' } as const

const CHANNEL_LABEL: Record<Channel, string> = { interrupt: '打断', badge: '角标', digest: '汇总', log: '只记录' }
/** 原因码的中文（服务端只有中文一版，同 webhook.ts 的说明）。best 在打断时就是「推送」；没打断时没有更具体的原因，写「综合下来不值得打断」。 */
const REASON_TEXT: Record<Exclude<Reason, 'best'>, string> = {
  safety: '安全类必推',
  user: '你建的规则，照推',
  budget: '这一小时打断已多',
  busy: '你正忙，回头再看',
  unrelated: '与持仓无关',
}
const NOT_WORTH = '综合下来不值得打断'

/** 收件箱「推送：」那一行：渠道和原因。 */
function describeDecision(channel: Channel, reason: Reason, groupWaitMs: number): string {
  const why = reason === 'best' ? null : REASON_TEXT[reason]
  if (channel === 'interrupt')
    return `${CHANNEL_LABEL.interrupt}，将推送（${why ? `${why}，` : ''}同类事件 ${groupWaitMs / 1000} 秒内合并成一条）`
  return `${CHANNEL_LABEL[channel]}，不推送（${why ?? NOT_WORTH}）`
}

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
  /** 这个事件涉及的风险敞口，占账户权益的比例（0 到 1，0 是与持仓无关）；口径由装配的一方定（monitor/service.ts）。 */
  exposure: (event: MonitorEvent) => number
  /** 现在的情境：交易时段与用户状态，由装配的一方定。 */
  context: () => AttentionContext
  /** 路由的状态（打断预算、处理概率）与决策日志。 */
  attention: AttentionStore
  send?: (destination: WebhookDestination, text: string, data: Record<string, unknown>) => Promise<SendResult>
  sendOptions?: SendOptions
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
    options.send ?? ((destination, text, data) => sendWebhookText(destination, text, data, options.sendOptions))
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
    const targets = options.destinations().filter((destination) => destination.enabled)
    const first = events[0]!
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
      const quiet = silenced(event)
      let status: string
      let attention: InboxInput['attention']
      let interrupt = false
      let exempt = false
      let ctx: AttentionContext | null = null
      if (quiet) {
        status = `静默中，没有推送（${quiet.note || '无备注'}）`
      } else {
        const state = options.attention.state()
        const params = options.attention.params
        ctx = options.context()
        const input: AttentionEvent = {
          code: event.code,
          tier: event.tier,
          subject: event.subject,
          ...(event.key === undefined ? {} : { key: event.key }),
          at: event.at,
          exposure: options.exposure(event),
        }
        const decision = decide(input, ctx, state, params)
        // 安全类与用户自己建的规则不受预算管，也不记进预算（0057 第 2 节第 1、2 条）。
        exempt = isSafety(input) || isUserRule(input)
        interrupt = decision.channel === 'interrupt'
        attention = { channel: decision.channel, reason: decision.reason, p: decision.p, value: decision.value }
        status = describeDecision(decision.channel, decision.reason, groupWait)
        options.attention.append(logRow(input, ctx, decision))
      }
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
        ...(attention ? { attention } : {}),
      })
      if (!interrupt || !ctx) return
      const existing = groups.get(event.code)
      if (existing) {
        existing.events.push(event)
        return
      }
      // 新开一组才是一次新的打断（同类合并进已有的一组不算）；安全类与用户建的规则不受预算管，也不抬普通事件的门槛。
      if (!exempt)
        options.attention.update(
          observeInterrupt(options.attention.state(), ctx, options.now(), options.attention.params.windowMs),
        )
      const group: Group = { code: event.code, events: [event], cancel: () => {} }
      group.cancel = options.after(groupWait, () => flush(event.code))
      groups.set(event.code, group)
    },
    tick() {
      const now = options.now()
      // 预算的对偶更新：打断多了门槛升高，安静下来落回去。门槛价没动就不写盘（每秒一次，不能每秒都写）。
      const before = options.attention.state()
      const stepped = stepBudget(before, options.attention.params, now)
      const moved = (Object.keys(stepped.lambda) as (keyof typeof stepped.lambda)[]).some(
        (session) => stepped.lambda[session] !== before.lambda[session],
      )
      options.attention.update(stepped, moved || before.stepAt === null)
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
