// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertCondition, AlertRule, AlertTrigger } from '@katanaview/alerts'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { CN_WATCH_CODES } from '@katanaview/market/cn-watch'
import { SOURCE_CN_WATCH, type InboxEntry } from '../connections/agent/inbox'

// 看板「监控通知」格的纯逻辑：今天的价格告警触发（告警镜像的触发记录）与 A 股异动（收件箱 cn-watch 条目的结构化要点）
// 合成行：同对象同类型一行并记次数，最近的在上，按类型筛，相对时间。取数在 panels/analysis/use-monitor-feed.ts。

/** 看板里这一格的工具编号。 */
export const MONITOR_TOOL = 'monitor-feed'

/** 异动读收件箱的哪个来源。 */
export const MONITOR_SOURCE = SOURCE_CN_WATCH

/** 类型的次序就是筛选条的次序：个股板上事件、拉升下跌、封单预警、板块，告警在最后（#3038 加了跌停、翘板、下跌、封单预警）。 */
const MONITOR_KINDS = [
  'limit_up',
  'limit_broken',
  'resealed',
  'limit_down',
  'limit_down_open',
  'rocket',
  'dive',
  'seal_up',
  'seal_down',
  'board',
  'alert',
] as const
export type MonitorKind = (typeof MONITOR_KINDS)[number]

const KIND_OF_CODE: Readonly<Record<string, Exclude<MonitorKind, 'alert'>>> = Object.fromEntries(
  Object.entries(CN_WATCH_CODES).map(([kind, code]) => [code, kind as Exclude<MonitorKind, 'alert'>]),
)

/** 徽记色调：涨跌读 --pnl-up / --pnl-down；价格告警用告警色，不染涨跌，方向只在要点文字上。 */
export type MonitorTone = 'up' | 'down' | 'alert'

/**
 * 炸板是封单被打开、往下走，是跌色；跌停、快速下跌是跌色；跌停翘板是跌停被打开、往上走，是涨色。封单预警看的是封单在变弱：涨停的炸板预警是跌色、
 * 跌停的翘板预警是涨色。板块异动按涨跌幅的正负（#3038 起板块规则能设下跌），这里写的是没有涨跌幅时的兜底。
 */
const KIND_TONE: Readonly<Record<Exclude<MonitorKind, 'alert'>, MonitorTone>> = {
  limit_up: 'up',
  limit_broken: 'down',
  resealed: 'up',
  limit_down: 'down',
  limit_down_open: 'up',
  rocket: 'up',
  dive: 'down',
  seal_up: 'down',
  seal_down: 'up',
  board: 'up',
}

const UP_CONDITIONS: ReadonlySet<AlertCondition> = new Set(['above', 'greater', 'up', 'upPct'])
const DOWN_CONDITIONS: ReadonlySet<AlertCondition> = new Set(['below', 'less', 'down', 'downPct'])

/** 告警条件的方向：上穿、高于、上涨是涨，下穿、低于、下跌是跌，穿越与通道类没有。 */
export const alertDirection = (condition: AlertCondition): 'up' | 'down' | undefined =>
  UP_CONDITIONS.has(condition) ? 'up' : DOWN_CONDITIONS.has(condition) ? 'down' : undefined

/** 合并后的一行：同一类型、同一对象（品种或板块）今天的几次事件，数值写最近一次的。 */
export type MonitorRow = {
  /** 类型|对象：行的稳定 id。 */
  id: string
  kind: MonitorKind
  /** 品种引用，或板块代码（BK0475）。 */
  subject: string
  /** 简称；告警与没有简称的是代码。 */
  name: string
  /** 代码（品种引用去掉场所）；告警与板块的名字已经是代码，这里是空串。 */
  code: string
  tone: MonitorTone
  direction?: 'up' | 'down'
  count: number
  /** 最近与最早一次的时刻（毫秒）。 */
  at: number
  first: number
  price?: number
  changePercent?: number
  /** 告警的条件（最近一次触发时的）；条件怎么写由画的一侧定。 */
  rule?: AlertRule & Pick<AlertTrigger, 'watch'>
  /** 合进这一行的收件箱条目里还没读的（点行时一起标已读）；告警没有已读。 */
  unread: readonly string[]
  /** 点这一行能不能换联动品种：板块代码不是品种，不换。 */
  linkable: boolean
}

/** 品种引用的代码部分：605990.XSHG → 605990；okx:BTC-USDT 这类不带场所后缀的原样。 */
const codeOf = (subject: string) => subject.replace(/\.[A-Z]{2,5}$/, '')

type Draft = Omit<MonitorRow, 'id' | 'count' | 'first' | 'unread'> & { unread: readonly string[] }

/**
 * 今天的异动条目与告警触发合成行：只留 today 认作今天的；没有要点、事件码不认识的条目不画。
 * 同类型同对象一行（次数、最早与最近的时刻、最近一次的数值、没读的条目）；最近的在上，同一刻按类型的次序。输入次序随意。
 */
export function monitorRows(
  entries: readonly InboxEntry[],
  triggers: readonly AlertTrigger[],
  today: (time: number) => boolean,
): MonitorRow[] {
  const rows = new Map<string, MonitorRow>()
  const add = (kind: MonitorKind, draft: Draft) => {
    const id = `${kind}|${draft.subject}`
    const found = rows.get(id)
    if (!found) return rows.set(id, { ...draft, id, kind, count: 1, first: draft.at })
    found.count += 1
    found.first = Math.min(found.first, draft.at)
    found.unread = [...found.unread, ...draft.unread]
    if (draft.at >= found.at)
      rows.set(id, { ...draft, id, kind, count: found.count, first: found.first, unread: found.unread })
  }
  for (const entry of entries) {
    const facts = entry.facts
    if (entry.source !== MONITOR_SOURCE || !facts || !today(entry.ts)) continue
    const kind = KIND_OF_CODE[facts.kind]
    if (!kind) continue
    const change = facts.changePercent
    const direction = change === undefined || change === 0 ? undefined : change > 0 ? 'up' : 'down'
    add(kind, {
      kind,
      subject: facts.subject,
      name: facts.name ?? codeOf(facts.subject),
      code: kind === 'board' ? '' : codeOf(facts.subject),
      tone: kind === 'board' && direction ? direction : KIND_TONE[kind],
      ...(direction ? { direction } : {}),
      at: entry.ts,
      ...(facts.price === undefined ? {} : { price: facts.price }),
      ...(change === undefined ? {} : { changePercent: change }),
      unread: entry.readAt === null ? [entry.id] : [],
      linkable: kind !== 'board',
    })
  }
  for (const trigger of triggers) {
    if (!today(trigger.at) || trigger.watch?.late) continue
    const direction = alertDirection(trigger.condition)
    add('alert', {
      kind: 'alert',
      subject: trigger.symbol,
      name: parseSymbolRef(trigger.symbol).code,
      code: '',
      tone: 'alert',
      ...(direction ? { direction } : {}),
      at: trigger.at,
      price: trigger.last,
      rule: {
        condition: trigger.condition,
        price: trigger.price,
        upper: trigger.upper,
        window: trigger.window,
        ...(trigger.watch ? { watch: trigger.watch } : {}),
      },
      unread: [],
      linkable: true,
    })
  }
  const order = (kind: MonitorKind) => MONITOR_KINDS.indexOf(kind)
  return [...rows.values()].sort((a, b) => b.at - a.at || order(a.kind) - order(b.kind) || a.id.localeCompare(b.id))
}

/** 筛选条上每一类的事件次数（不是行数），今天没有的类型不列。 */
export function kindCounts(rows: readonly MonitorRow[]): { kind: MonitorKind; count: number }[] {
  return MONITOR_KINDS.flatMap((kind) => {
    const count = rows.reduce((sum, row) => (row.kind === kind ? sum + row.count : sum), 0)
    return count > 0 ? [{ kind, count }] : []
  })
}

/** 按类型筛：null 是全部。 */
export const filterRows = (rows: readonly MonitorRow[], kind: MonitorKind | null): readonly MonitorRow[] =>
  kind === null ? rows : rows.filter((row) => row.kind === kind)

/** 文字由画的一侧用 t 写：不到一分钟是「刚刚」，一小时内是分钟，再往上是小时。 */
export type Age = { unit: 'now' } | { unit: 'm' | 'h'; value: number }

/** 距今多久；钟比事件早（服务与页面差一点）也算刚刚。 */
export function ageOf(at: number, now: number): Age {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return { unit: 'now' }
  if (minutes < 60) return { unit: 'm', value: minutes }
  return { unit: 'h', value: Math.floor(minutes / 60) }
}

/** 新出现的行（上一轮没有的 id）；第一轮没有「新」，免得一开格子整列都在闪。 */
export function freshRows(previous: ReadonlySet<string> | null, rows: readonly MonitorRow[]): Set<string> {
  if (previous === null) return new Set()
  return new Set(rows.filter((row) => !previous.has(row.id)).map((row) => row.id))
}
