// SPDX-License-Identifier: AGPL-3.0-only
// 事件流（#1991 M1）：断线、恢复、实例报错、未同步、告警触发、急停，一律带严重度与「是否需要人动作」。
// 三级（能力地图 3.5 的约定；Grafana 的 severity 标签是同一思路）：action 要人处理、notice 要人知道、record 只记录。
// 只有 action 推到手机（alerts/router.ts）；三级都进通知中心与事件流。排序：没解除的 action 在最前（「异常排在最前」），再是 notice，最后 record，同级新的在前。
// 文字不在这里写：事件带 code 与参数，界面按语言翻；推送正文由路由用同一份 code 拼（服务端只有中文一版，同 webhook.ts 的说明）。

export const TIERS = ['action', 'notice', 'record'] as const
export type Tier = (typeof TIERS)[number]

/** 事件流容量：起步值，待定（#1996）。 */
export const MAX_EVENTS = 500

export type MonitorEvent = {
  id: string
  at: number
  tier: Tier
  /** 要人动作吗（等于 tier === 'action'，单独写出来给界面与接收端读，不用它们去推）。 */
  needsAction: boolean
  /** 稳定的事件码，例：link.down、link.up、instance.error、instance.unsynced、alert.price、alert.health、estop.done。 */
  code: string
  /** 谁的事：组件 id 或品种。 */
  subject: string
  /** 给人看的细节（数据源的原话、品种与价格……），不翻。 */
  detail: string
  /** 同一个状况的键：同键的事件合并、解除时一起标解除（例：link.down:okx-demo）。没有就不参与合并。 */
  key?: string
  /** 事件来源里的编号（价格告警是触发记录的 id），投递记录用它对回触发。 */
  ref?: string
  /** 涨还是跌（价格告警的条件方向）：推送邮件按用户的涨跌配色给这一行上色（#3089）。没有方向的事件不写。 */
  tone?: 'up' | 'down'
  /** 状况解除的时刻（恢复了、同步上了）；null 是还在。record 级没有这一项。 */
  resolvedAt: number | null
}

export type EventInput = Omit<MonitorEvent, 'id' | 'at' | 'needsAction' | 'resolvedAt'> & { at?: number }

export type EventLog = {
  append(input: EventInput): MonitorEvent
  /** 把这个键下没解除的事件标成解除；返回解除了几条。 */
  resolve(key: string, at?: number): number
  /** 这个键下有没有没解除的。 */
  open(key: string): boolean
  /** 排好序的全部（异常在最前）。 */
  list(): MonitorEvent[]
  /** 事件来了就通知（告警引擎订阅）；返回取消订阅。 */
  subscribe(listener: (event: MonitorEvent) => void): () => void
}

const RANK: Record<Tier, number> = { action: 0, notice: 1, record: 2 }

/** 排序：没解除的 action > 没解除的 notice > 其余（解除了的、record），同组新的在前。 */
export function rankEvents(events: readonly MonitorEvent[]): MonitorEvent[] {
  const group = (event: MonitorEvent) =>
    event.resolvedAt === null && event.tier !== 'record' ? RANK[event.tier] : 2 + RANK[event.tier]
  return [...events].sort((a, b) => group(a) - group(b) || b.at - a.at)
}

export function createEventLog(
  now: () => number = Date.now,
  newId: () => string = () => crypto.randomUUID(),
): EventLog {
  const events: MonitorEvent[] = []
  const listeners = new Set<(event: MonitorEvent) => void>()
  return {
    append(input) {
      const { at, ...rest } = input
      const event: MonitorEvent = {
        ...rest,
        id: newId(),
        at: at ?? now(),
        needsAction: input.tier === 'action',
        resolvedAt: null,
      }
      events.push(event)
      // 带键、没解除的不占名额也不挤掉：挤掉就再也不提醒，或者每帧重报一次
      const spare = events.filter((item) => !(item.key && item.resolvedAt === null))
      for (const item of spare.slice(0, Math.max(0, spare.length - MAX_EVENTS))) events.splice(events.indexOf(item), 1)
      for (const listener of listeners) listener(event)
      return event
    },
    resolve(key, at = now()) {
      let count = 0
      for (const event of events) {
        if (event.key === key && event.resolvedAt === null) {
          event.resolvedAt = at
          count += 1
        }
      }
      return count
    },
    open: (key) => events.some((event) => event.key === key && event.resolvedAt === null),
    list: () => rankEvents(events),
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
