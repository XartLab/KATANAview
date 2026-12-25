// SPDX-License-Identifier: AGPL-3.0-only
import { isSupportingDocument, REMINDER_LEVELS, type ReminderType } from '@katanaview/market/cn-announcements'
import { cnAnnouncementsCoverage, type CnAnnouncementsCoverage } from '@katanaview/market/wire/cn/premarket'
import { plainText } from './format'
import type { MineSymbols } from './key-news-model'
import type { TableRow } from './table-rows'

// 「今日重要提醒」件的界面整形（#2745，复盘吧 Z98）：cn.announcements（kind: reminders）的行 → 一件件的事（归类在服务侧做好了），
// 标出自选与持仓，按类别、自己的票与搜索词筛，再按类别或按天分组。跟另两个工具的分工：这里只看上一次收盘以来的公告、写明取没取全；
// 重点资讯（key-news-model.ts）把快讯与公告去重分层；事件日历（cn-events-model.ts）看未来的日期。

/** 进提醒的类别，次序是分组与药丸的次序（要当心的在前）。 */
export const REMINDER_TYPES = Object.keys(REMINDER_LEVELS) as ReminderType[]

/** 一件事：公司自己的一条公告；同一家同一类里中介出的配套文件收在 extra 里。 */
export type Reminder = {
  id: string
  time: number
  type: ReminderType
  /** 联动用的品种编号；认不出交易所的代码（B 股、基金）是 null。 */
  symbol: string | null
  code: string
  name: string
  title: string
  url: string | null
  watched: boolean
  held: boolean
  /** 收在这一条下面的配套文件的标题。 */
  extra: string[]
}

export const isMine = (item: Reminder): boolean => item.watched || item.held
export const isRisk = (item: Reminder): boolean => REMINDER_LEVELS[item.type] === 'risk'

/**
 * 行 → 事，次序照服务给的（新的在前）。中介的配套文件（会计师、律师、保荐对问询函的回复……）收进同一家同一类里公司自己的那一条；
 * 公司自己没有公告的照样单列。2026-12-21 那天心脉医疗回复问询函一件事出了 4 份公告，不收就占四行。
 */
export function remindersOf(rows: readonly TableRow[], mine: MineSymbols): Reminder[] {
  const watch = new Set(mine.watchlist)
  const hold = new Set(mine.holdings)
  const items = rows.flatMap((row): Reminder[] => {
    const type = row.type as ReminderType
    if (!REMINDER_TYPES.includes(type) || typeof row.time !== 'number' || !Number.isFinite(row.time)) return []
    const raw = plainText(row.symbol)
    return [
      {
        id: plainText(row.id),
        time: row.time,
        type,
        symbol: raw.includes('.') ? raw : null,
        code: raw.split('.')[0]!,
        name: plainText(row.name),
        title: plainText(row.title),
        url: typeof row.url === 'string' && row.url !== '' ? row.url : null,
        watched: watch.has(raw),
        held: hold.has(raw),
        extra: [],
      },
    ]
  })
  const keyOf = (item: Reminder) => `${item.type}/${item.code}`
  const own = new Map<string, Reminder>()
  for (const item of items) if (!isSupportingDocument(item.title) && !own.has(keyOf(item))) own.set(keyOf(item), item)
  return items.filter((item) => {
    const main = isSupportingDocument(item.title) ? own.get(keyOf(item)) : undefined
    main?.extra.push(item.title)
    return main === undefined
  })
}

/** 面板参数（/params，决策记录 0039：点一行换了联动品种、面板重建时还在）。 */
export type ReminderParams = {
  types: readonly ReminderType[]
  mineOnly: boolean
  q: string
  order: 'desc' | 'asc'
  grouped: boolean
}

export function reminderParams(value: unknown): ReminderParams {
  const params =
    typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  return {
    types: REMINDER_TYPES.filter((type) => Array.isArray(params.types) && params.types.includes(type)),
    mineOnly: params.mineOnly === true,
    q: typeof params.q === 'string' ? params.q : '',
    order: params.order === 'asc' ? 'asc' : 'desc',
    grouped: params.grouped !== false,
  }
}

/** 比对用的写法：全角半角统一（NFKC）、不分大小写、去掉简称里的空格（「英 力 特」）。 */
const fold = (text: string) => text.normalize('NFKC').toLowerCase()

/** 类别不选是全部；搜索词按空白拆开，每个词都要在代码、简称、标题（含收起来的配套文件）里出现。 */
export function filterReminders(items: readonly Reminder[], params: ReminderParams): Reminder[] {
  const words = fold(params.q).split(/\s+/).filter(Boolean)
  return items.filter((item) => {
    if (params.types.length > 0 && !params.types.includes(item.type)) return false
    if (params.mineOnly && !isMine(item)) return false
    if (words.length === 0) return true
    const name = fold(item.name)
    const haystack = [item.symbol ?? item.code, name, name.replace(/\s/g, ''), item.title, ...item.extra]
      .map(fold)
      .join('\n')
    return words.every((word) => haystack.includes(word))
  })
}

/** 一组：自己的票（按类别分组时置顶）、一个类别、或一天（day 是那一天里的一个时刻）。 */
export type ReminderGroup =
  | { kind: 'mine'; items: Reminder[] }
  | { kind: 'type'; type: ReminderType; items: Reminder[] }
  | { kind: 'day'; day: string; items: Reminder[] }

/**
 * 按时间排好、分好组，空的组不出。按类别分组时自己的票拿出来置顶、要当心的在前（不在类别里再出现一遍，各组条数加起来就是总数）；
 * 不分类时按天分，dayOf 把时刻换成显示时区的日子。同一刻的照服务给的次序。
 */
export function groupReminders(
  items: readonly Reminder[],
  { order, grouped }: Pick<ReminderParams, 'order' | 'grouped'>,
  dayOf: (time: number) => string,
): ReminderGroup[] {
  const sign = order === 'asc' ? 1 : -1
  const sorted = [...items].sort((a, b) => (a.time - b.time) * sign)
  if (!grouped)
    return [...new Set(sorted.map((item) => dayOf(item.time)))].map((day) => ({
      kind: 'day',
      day,
      items: sorted.filter((item) => dayOf(item.time) === day),
    }))
  const groups: ReminderGroup[] = [
    { kind: 'mine', items: sorted.filter(isMine).sort((a, b) => Number(isRisk(b)) - Number(isRisk(a))) },
    ...REMINDER_TYPES.map((type) => ({
      kind: 'type' as const,
      type,
      items: sorted.filter((item) => item.type === type && !isMine(item)),
    })),
  ]
  return groups.filter((group) => group.items.length > 0)
}

/** 表头的覆盖范围与读取时刻（契约 wire/cn/premarket.ts）：线上来的数按 schema 校验，对不上当没有。 */
export function coverageOf(table: unknown): {
  coverage: CnAnnouncementsCoverage | null
  readAt: number | null
  /** 没取全是因为还在往前翻（下次刷新会更多），不是翻到头了或出错了。 */
  paging: boolean
} {
  const head =
    typeof table === 'object' && table !== null
      ? (table as { coverage?: unknown; availableAt?: unknown; source?: { incomplete?: unknown } })
      : {}
  const parsed = cnAnnouncementsCoverage.safeParse(head.coverage)
  const readAt = typeof head.availableAt === 'number' && Number.isFinite(head.availableAt) ? head.availableAt : null
  const incomplete = head.source?.incomplete
  // 本机服务的写法见 service exchanges/ashare/cninfo.ts 的 incompleteOf。
  const paging = typeof incomplete === 'string' && incomplete.startsWith('Still paging')
  return { coverage: parsed.success ? parsed.data : null, readAt, paging }
}
