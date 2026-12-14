// SPDX-License-Identifier: AGPL-3.0-only
import { CN_WATCH_CODES } from '@katanaview/market/cn-watch'
import { FACT_ALERT_PRICE, SOURCE_ALERTS, SOURCE_CN_WATCH, type InboxEntry } from '../connections/inbox'

// 看板的「监控通知」格（#2847，TSP D12）：把收件箱里今天的价格告警触发与 A 股异动排成一列，同一只票同类事件合成一行并记次数。
// 这里只有纯函数：认类型、合并、排序、按类型筛、相对时间；取数在 panels/analysis/use-monitor-feed.ts，画在 panels/analysis/MonitorTile。
// 思路参照 tick-stock-panel（MIT）的看板「监控中心」：frontend/src/components/dashboard/registry.tsx 的 MonitorSection（id monitor）与
// widgets.tsx 的 MonitorWidget（提交 ee36b0f，2026-12-15 读）：一行是代码、简称、价格、涨跌幅、来源胶囊与时刻，板块告警不参与换个股，
// 格头一个链接去触发记录。没抄代码；比它多的是按类型上色的徽记、同票同类合并计次、相对时间加悬停绝对时刻、按类型筛、未读跟收件箱同一份。
// 数据只读收件箱条目的结构化要点（facts，#2847 第一个提交）：没有 facts 的旧条目不画（不拆中文正文、不猜）。

/** 看板里这一格的工具编号。 */
export const MONITOR_TOOL = 'monitor-feed'

/** 这一格读收件箱的哪几个来源。 */
export const MONITOR_SOURCES = [SOURCE_ALERTS, SOURCE_CN_WATCH] as const

/** 事件类型：A 股异动五种（市场包 cn-watch.ts 的 CnWatchKind）加价格告警。次序就是筛选条的次序：先个股的板上事件，再拉升、板块，告警在最后。 */
const MONITOR_KINDS = ['limit_up', 'limit_broken', 'resealed', 'rocket', 'board', 'alert'] as const
export type MonitorKind = (typeof MONITOR_KINDS)[number]

const KIND_OF_CODE: Readonly<Record<string, MonitorKind>> = {
  [CN_WATCH_CODES.limit_up]: 'limit_up',
  [CN_WATCH_CODES.limit_broken]: 'limit_broken',
  [CN_WATCH_CODES.resealed]: 'resealed',
  [CN_WATCH_CODES.rocket]: 'rocket',
  [CN_WATCH_CODES.board]: 'board',
  [FACT_ALERT_PRICE]: 'alert',
}

/**
 * 徽记的色调：涨、跌（读 --pnl-up / --pnl-down，跟着用户的涨跌配色设置换）或告警（读状态语气的 info token）。
 * 价格告警不染涨跌色（#2849 设计评审）：跟涨停、炸板这类方向事件混在一起读不出它是告警；方向只在要点文字的颜色上（direction）。
 */
export type MonitorTone = 'up' | 'down' | 'alert'

/** 类型的色调：涨停、回封、快速拉升、板块异动（只认上涨，cn-watch.ts 的 BOARD_SURGE_PERCENT）是涨色；炸板是封单被打开、往下走，是跌色。 */
const KIND_TONE: Readonly<Record<Exclude<MonitorKind, 'alert'>, MonitorTone>> = {
  limit_up: 'up',
  limit_broken: 'down',
  resealed: 'up',
  rocket: 'up',
  board: 'up',
}

/** 合并后的一行：同一个类型、同一个对象（品种或板块）今天的几次事件。数值写最近那一次的。 */
export type MonitorRow = {
  /** 类型|对象：行的稳定 id。 */
  id: string
  kind: MonitorKind
  /** 品种引用（605990.XSHG）、告警的品种，或板块代码（BK0475）。 */
  subject: string
  /** 简称（没有就是代码）。 */
  name: string
  /** 代码（A 股品种引用去掉场所；板块是板块代码）；价格告警是空串（名字就是代码，告警发的时候取的 parseSymbolRef 的 code）。 */
  code: string
  tone: MonitorTone
  /** 要点的方向：异动按涨跌幅的正负，价格告警按条件（facts.direction，src/shell/alert-inbox.ts 定；穿越与通道没有）。 */
  direction?: 'up' | 'down'
  /** 今天发生了几次。 */
  count: number
  /** 最近一次与最早一次的时刻（毫秒）。 */
  at: number
  first: number
  price?: number
  changePercent?: number
  /** 价格告警的条件（「上穿 12.30」）。 */
  detail?: string
  /** 合进这一行的条目里还没读的（点行时一起标已读）。 */
  unread: readonly string[]
  /** 点这一行能不能换联动品种：板块异动的板块代码不是品种，不换（同 TSP：板块告警不参与个股切换）。 */
  linkable: boolean
}

/** 一条收件箱条目认成哪一类；不是这两个来源、没有要点、事件码不认识的是 null。 */
export function monitorKind(entry: InboxEntry): MonitorKind | null {
  if (!(MONITOR_SOURCES as readonly string[]).includes(entry.source) || !entry.facts) return null
  return KIND_OF_CODE[entry.facts.kind] ?? null
}

/** 品种引用的代码部分：605990.XSHG → 605990；okx:BTC-USDT 这类不带场所后缀的原样。 */
const codeOf = (subject: string) => subject.replace(/\.[A-Z]{2,5}$/, '')

/**
 * 今天的条目合成行：只留 today 认作今天的、认得出类型的；同类型同对象合成一行（次数、最早与最近的时刻、最近一次的数值、没读的条目）；
 * 最近发生的在上，同一刻按类型的次序。条目的次序随意（收件箱两页拼起来的）。
 */
export function monitorRows(entries: readonly InboxEntry[], today: (time: number) => boolean): MonitorRow[] {
  const rows = new Map<string, MonitorRow>()
  for (const entry of entries) {
    const kind = monitorKind(entry)
    const facts = entry.facts
    if (kind === null || !facts || !today(entry.ts)) continue
    const id = `${kind}|${facts.subject}`
    const found = rows.get(id)
    const unread = entry.readAt === null ? [entry.id] : []
    if (found) {
      found.count += 1
      found.first = Math.min(found.first, entry.ts)
      found.unread = [...found.unread, ...unread]
      if (entry.ts < found.at) continue
    }
    const tone = kind === 'alert' ? 'alert' : KIND_TONE[kind]
    const change = facts.changePercent
    const direction =
      kind === 'alert' ? facts.direction : change === undefined || change === 0 ? undefined : change > 0 ? 'up' : 'down'
    rows.set(id, {
      id,
      kind,
      subject: facts.subject,
      name: facts.name ?? codeOf(facts.subject),
      code: kind === 'alert' ? '' : codeOf(facts.subject),
      tone,
      ...(direction ? { direction } : {}),
      count: found?.count ?? 1,
      at: entry.ts,
      first: found?.first ?? entry.ts,
      ...(facts.price === undefined ? {} : { price: facts.price }),
      ...(facts.changePercent === undefined ? {} : { changePercent: facts.changePercent }),
      ...(facts.detail === undefined ? {} : { detail: facts.detail }),
      unread: found?.unread ?? unread,
      linkable: kind !== 'board',
    })
  }
  const order = (kind: MonitorKind) => MONITOR_KINDS.indexOf(kind)
  return [...rows.values()].sort((a, b) => b.at - a.at || order(a.kind) - order(b.kind) || a.id.localeCompare(b.id))
}

/** 筛选条上每一类的事件次数（不是行数），按 MONITOR_KINDS 的次序，今天没有的类型不列。 */
export function kindCounts(rows: readonly MonitorRow[]): { kind: MonitorKind; count: number }[] {
  return MONITOR_KINDS.flatMap((kind) => {
    const count = rows.reduce((sum, row) => (row.kind === kind ? sum + row.count : sum), 0)
    return count > 0 ? [{ kind, count }] : []
  })
}

/** 按类型筛：null 是全部。 */
export const filterRows = (rows: readonly MonitorRow[], kind: MonitorKind | null): readonly MonitorRow[] =>
  kind === null ? rows : rows.filter((row) => row.kind === kind)

/** 文字由组件用 t 写（这里不碰语言）：不到一分钟是「刚刚」，一小时内是分钟，再往上是小时。 */
export type Age = { unit: 'now' } | { unit: 'm' | 'h'; value: number }

/** 距今多久；钟比事件早（服务与页面的钟差一点）也算刚刚。 */
export function ageOf(at: number, now: number): Age {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return { unit: 'now' }
  if (minutes < 60) return { unit: 'm', value: minutes }
  return { unit: 'h', value: Math.floor(minutes / 60) }
}

/** 新出现的行（上一轮没有的 id）：给极轻的进入提示；第一轮没有「新」，免得一开格子整列都在闪。 */
export function freshRows(previous: ReadonlySet<string> | null, rows: readonly MonitorRow[]): Set<string> {
  if (previous === null) return new Set()
  return new Set(rows.filter((row) => !previous.has(row.id)).map((row) => row.id))
}
