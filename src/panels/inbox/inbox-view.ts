// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef } from '@katanaview/market/catalog'
import { CN_WATCH_CODES } from '@katanaview/market/cn-watch'
import { t } from '@lingui/core/macro'
import type { ChatSession } from '../../connections/agent/chat-backend'
import {
  SOURCE_ALERTS,
  SOURCE_CN_WATCH,
  SOURCE_OPENALICE,
  SOURCE_SERVICE,
  SOURCE_TASKS,
  type InboxEntry,
} from '../../connections/agent/inbox'
import { reportTitle } from '../../connections/agent/inbox-alice'
import type { Outage } from '../../connections/agent/inbox-outages'
import { formatDateTime } from '../../time/format'
import type { AgentId } from '../../connections/agent/agents'

// 收件箱格子里不碰 React 的事：来源的名字、列表上写的标题、「回到会话」回哪个会话、翻页的合并。

/** 来源的名字：内置的有中文名，别的（以后接的来源）直接写它的 id。 */
export function sourceLabel(source: string): string {
  switch (source) {
    case SOURCE_OPENALICE:
      return 'OpenAlice'
    case SOURCE_SERVICE:
      return t`本机服务`
    case SOURCE_ALERTS:
      return t`价格告警`
    case SOURCE_TASKS:
      return t`无人值守任务`
    case SOURCE_CN_WATCH:
      return t`A 股异动`
    default:
      return source
  }
}

/** 列表上的标题：条目自己的标题，没有就取正文第一行；都没有是空串。 */
export const entryTitle = (entry: InboxEntry): string => entry.title ?? reportTitle(entry.body)

/**
 * 各后端认得哪些来源的会话：OpenAlice 的会话只在连着 OpenAlice（或模拟）时回得去；MCP 对话不经收件箱出报告，哪份报告都回不去。
 * Record 让新增后端时编译不过，逼着在这里答一次。
 */
const RETURNS_TO: Record<AgentId, (source: string) => boolean> = {
  openalice: () => true,
  sim: () => true,
  builtin: (source) => source !== SOURCE_OPENALICE,
  mcp: () => false,
}

/** 「回到会话」回哪个会话：有人看着的会话（interactive）带会话 id 与它所在的工作区。无人值守的运行（headless）与手动放的（manual）没有会话可回，是 null。 */
export function jumpSession(entry: InboxEntry, connected: AgentId | null): ChatSession | null {
  const { kind, sessionId, workspaceId } = entry.origin
  if (kind !== 'interactive' || !sessionId || !workspaceId || connected === null) return null
  return RETURNS_TO[connected](entry.source) ? { wsId: workspaceId, sessionId } : null
}

/** 断线的是谁：engine 是交易引擎，source:okx 这类是数据源，instance:* 是策略实例。 */
export function linkName(subject: string): string {
  if (subject === 'engine') return t`交易引擎`
  const [kind, id] = [subject.slice(0, subject.indexOf(':')), subject.slice(subject.indexOf(':') + 1)]
  if (kind === 'source') return t`${id.toUpperCase()} 行情`
  if (kind === 'instance') return t`策略 ${id}`
  return subject
}

/** 合成一行的断线点开后的正文：每次什么时候记下断线、什么时候恢复。行情断满 30 秒才记（#3637），所以不拿两个时刻相减写断了多久。 */
export const outageText = (outages: readonly Outage[]): string =>
  outages
    .map(({ from, to }) =>
      from === null
        ? `- ${t`${formatDateTime(to)} 恢复`}`
        : `- ${t`${formatDateTime(from)} 记下断线，${formatDateTime(to)} 恢复`}`,
    )
    .join('\n')

type AlertChartTarget = { symbol: string; at: number }

// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 解析旧版服务端写入收件箱的固定中文，非界面文字
const ALERT_PREFIXES = { title: ['提醒触发：', '错过的提醒：'], body: ['**提醒触发**', '**错过的提醒**'] }
const ALERT_SUBJECT_LINE = /^- \u5bf9\u8c61\uff1a(.+)$/m

function symbolTarget(raw: string | undefined): string | null {
  const text = raw?.trim() ?? ''
  if (!text || /[\s\u3001,\uff0c]/.test(text)) return null
  return parseSymbolRef(text).venue !== null ? text : null
}

/** 带具体品种的提醒条目（价格告警、A 股个股/封单异动，及旧版价格告警正文）：能点「看图」跳到触发那一根。 */
export function alertChartTarget(entry: InboxEntry): AlertChartTarget | null {
  if (entry.facts) {
    if (entry.facts.kind === CN_WATCH_CODES.board) return null
    const symbol = symbolTarget(entry.facts.subject)
    return symbol ? { symbol, at: entry.ts } : null
  }
  if (entry.source !== SOURCE_ALERTS) return null
  for (const prefix of ALERT_PREFIXES.title) {
    if (entry.title?.startsWith(prefix)) {
      const symbol = symbolTarget(entry.title.slice(prefix.length))
      if (symbol) return { symbol, at: entry.ts }
    }
  }
  if (ALERT_PREFIXES.body.some((prefix) => entry.body.startsWith(prefix))) {
    const matched = entry.body.match(ALERT_SUBJECT_LINE)
    const symbol = symbolTarget(matched?.[1])
    if (symbol) return { symbol, at: entry.ts }
  }
  return null
}

/** 第一页（每次拉新的）接上已经往旧翻出来的那几页，同一条只留一份。 */
export function mergePages(first: readonly InboxEntry[], older: readonly InboxEntry[]): InboxEntry[] {
  const seen = new Set(first.map((entry) => entry.id))
  return [...first, ...older.filter((entry) => !seen.has(entry.id))]
}
