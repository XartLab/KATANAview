// SPDX-License-Identifier: AGPL-3.0-only
// MCP 事件流的续传账（#2778，TSP 对齐表 O04）：纯函数。事件进来编一个号，Agent 断开后带 Last-Event-ID 回来，从这一号之后补推，不丢。
// 口径照 TSP（MIT，提交 ef7a9c9，2026-12-07 读）backend/app/api/events.py：SSE 推告警等事件、按令牌的范围过滤。
// 它没有续传：每个订阅者一个内存队列，断开期间的事件就没了（重连只能换新票据从头听）。这里补上：
// 编号是 <启动编号>-<序号>，序号每次启动从 1 起；带回来的启动编号对不上，说明服务重启过，重启前的事件补不回来，先告诉 Agent 有缺口（gap: restarted）再推缓冲里全部的。
// 缓冲只留最近 MAX_JOURNAL 条：带回来的号比缓冲里最旧的还旧，中间被挤掉了，同样先报缺口（gap: evicted）。
// 事件只带编号与摘要（ref 是来源里的编号，Agent 要细节用工具按它查），不带行情与账户数据。

/** 三类事件：告警触发、监控规则触发、无人值守任务完成。令牌的事件范围就是这三类的子集。 */
export const EVENT_KINDS = ['alert', 'rule', 'task'] as const
export type EventKind = (typeof EVENT_KINDS)[number]

/** 续传缓冲：同监控事件流的容量 MAX_EVENTS（monitor/events.ts，起步值，#1996），待实测（#2779）。 */
export const MAX_JOURNAL = 500
/** 摘要最长几个字符：起步值，待实测（#2779）；一句话够用，长的细节让 Agent 按编号去查。 */
export const MAX_SUMMARY = 200

export type McpEvent = {
  /** 续传编号 <启动编号>-<序号>，SSE 的 id: 行就是它。 */
  id: string
  kind: EventKind
  /** 来源里的编号：价格告警的触发记录 id、监控事件 id、任务运行 id。 */
  ref: string
  summary: string
  at: number
}

export type EventInput = Omit<McpEvent, 'id'>

export type Journal = {
  /** 这次启动的编号（不含 -）。 */
  epoch: string
  /** 最近一条的序号；还没有事件是 0。 */
  seq: number
  /** 缓冲，旧的在前。 */
  events: readonly McpEvent[]
}

export type Gap = 'restarted' | 'evicted'
export type Resume = { gap: Gap | null; events: McpEvent[] }

export const emptyJournal = (epoch: string): Journal => ({ epoch, seq: 0, events: [] })

export const clipSummary = (text: string): string => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= MAX_SUMMARY ? flat : `${flat.slice(0, MAX_SUMMARY - 1)}…`
}

const seqOf = (event: McpEvent) => Number(event.id.slice(event.id.lastIndexOf('-') + 1))

export function append(
  journal: Journal,
  input: EventInput,
  capacity = MAX_JOURNAL,
): { journal: Journal; event: McpEvent } {
  const seq = journal.seq + 1
  const event: McpEvent = { ...input, summary: clipSummary(input.summary), id: `${journal.epoch}-${seq}` }
  const events = [...journal.events, event]
  return { journal: { ...journal, seq, events: events.slice(Math.max(0, events.length - capacity)) }, event }
}

/**
 * 续传：从 Last-Event-ID 之后补推哪些、要不要先报缺口。没带（新开的流）不补，只听之后的。
 * 缺口按没过滤的整条流算（缺的可能是这个令牌看不到的那类，照样报，让 Agent 自己去对账），补推的再按令牌的事件范围过滤。
 */
export function since(journal: Journal, lastEventId: string | null, kinds: readonly EventKind[]): Resume {
  if (lastEventId === null || lastEventId === '') return { gap: null, events: [] }
  const allowed = (event: McpEvent) => kinds.includes(event.kind)
  const match = /^([A-Za-z0-9]+)-(\d+)$/.exec(lastEventId)
  // 认不出来的号、别的启动的号：当作服务重启过，缓冲里有的全补。
  if (!match || match[1] !== journal.epoch) return { gap: 'restarted', events: journal.events.filter(allowed) }
  const last = Number(match[2])
  const oldest = journal.events[0]
  const evicted = oldest !== undefined ? last < seqOf(oldest) - 1 : last < journal.seq
  return {
    gap: evicted ? 'evicted' : null,
    events: journal.events.filter((event) => seqOf(event) > last && allowed(event)),
  }
}

/** 令牌的事件范围：认得的类，去重、按固定次序；不是数组或有认不得的回 null。 */
export function parseKinds(value: unknown): EventKind[] | null {
  if (!Array.isArray(value)) return null
  if (!value.every((item) => typeof item === 'string' && (EVENT_KINDS as readonly string[]).includes(item))) return null
  return EVENT_KINDS.filter((kind) => value.includes(kind))
}
