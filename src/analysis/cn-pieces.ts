// SPDX-License-Identifier: AGPL-3.0-only
import {
  boardKindOf,
  type BoardKind,
  type StreakValue,
  type ThemeCardData,
  type TimelineItem,
} from '@katana-ui/react/cn'
import { windowSortKey, type LimitWindow } from '@katanaview/market/cn-limit-window'
import { formatTime } from '../time/format'
import type { DisplayZone } from '../time/zone-core'
import { isStaleValue, isUnavailable, plainText, staleOf, type Stale } from './format'
import type { TableRow } from './table-rows'

// A 股件（MarketPulse、ThemeCards、LimitTimeline、Sentiment，#2194）要的几处纯转换：行 → 件的数据。
// 只做取数与归并，不画；画在 adapters/ 下的 PulseView、SentimentView、ThemeCardsView、TimelineView。KatanaUI 的 A 股件包（@katana-ui/react/cn）管件本身，这里管我们数据集的形状。

const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/**
 * 「首板」「3天2板」「2板」「2连板」这类连板文字 → 连板值；认不出的返回 null（调用方照原文写）。
 * 来源：东方财富与同花顺的连板写法（cn.limitUpReasons 的 streakLabel、cn.hotStocks 的 tag），2026-11-26 读本仓库的数据集说明。
 */
export function parseStreakLabel(text: string): StreakValue | null {
  const label = text.trim()
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 这是要认的数据写法（上游写「首板」），不是界面文案
  if (label === '首板') return { boards: 1 }
  const daysBoards = /^(\d+)\s*天\s*(\d+)\s*板$/.exec(label)
  if (daysBoards) return { boards: Number(daysBoards[2]), days: Number(daysBoards[1]) }
  const boards = /^(\d+)\s*(?:连)?板$/.exec(label)
  if (boards) return { boards: Number(boards[1]) }
  // 模拟源与本机假上游的写法：'first' 与 `${n}/${n}`（斜杠后面是板数），同 packages/market/src/cn-themes.ts 的 streakOfLabel
  // （2026-11-12 读 ths.ts、fake-ashare.ts、模拟源核对）。模拟行情下题材卡成员右边一排「—」就是因为这里认不出它们（2026-11-27 在浏览器里看到）。
  if (label === 'first') return { boards: 1 }
  const slash = /^\d+\s*\/\s*(\d+)$/.exec(label)
  return slash && Number(slash[1]) >= 1 ? { boards: Number(slash[1]) } : null
}

/** 一格里的连板：数当板数，文字按 parseStreakLabel 拆，取不到（没有、不是连板写法）是 null。 */
export function streakOf(value: unknown): number | StreakValue | null {
  const raw = isStaleValue(value) ? value.value : value
  if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 1 ? raw : null
  return typeof raw === 'string' ? parseStreakLabel(raw) : null
}

/** 板块：代码认出创业板、科创板、北交所；名称以 ST 开头的认 ST。认不出（不是六位数字的代码）是 null。 */
export const boardOf = (code: unknown, name?: unknown): BoardKind | null =>
  boardKindOf(typeof code === 'string' ? code : null, typeof name === 'string' ? name : null)

/** 涨停原因按「+」拆成题材（同花顺的写法，同 cn.themes 的拆法）；空串与重复的去掉。 */
export function splitThemes(text: unknown, separator = '+'): string[] {
  const raw = plainText(text)
  if (!raw) return []
  return [...new Set(raw.split(separator).map((item) => item.trim()))].filter((item) => item !== '')
}

/** 毫秒时间戳 → 交易所时区的「09:36:12」；不是时间写 null。 */
export const clockAt = (value: unknown, zone: DisplayZone): string | null => {
  const raw = isStaleValue(value) ? value.value : value
  const ms = finite(raw)
  return ms === null ? null : formatTime(ms, false, zone)
}

const streakBoards = (value: unknown): number => {
  const streak = streakOf(value)
  return typeof streak === 'number' ? streak : (streak?.boards ?? 0)
}

/** 涨停时间线的一只票。 */
export type TimelineFields = {
  code: string
  name: string
  /** 首封时刻（毫秒时间戳）。 */
  time: string
  /** 连板：数或「3天2板」。 */
  streak?: string
  /** 涨停原因，多个题材用「+」连。 */
  themes?: string
}

/**
 * 涨停时间线要的票：代码、名字、首封时刻、连板、题材；成交额从另一张表（涨停池）按代码补，补不到是 null（件写「—」）。
 * 同一个代码只留第一行（同花顺的表一只票一行，防的是上游重复）。
 */
export function timelineItems(
  rows: readonly TableRow[],
  fields: TimelineFields,
  zone: DisplayZone,
  amounts?: { rows: readonly TableRow[]; codeField: string; amountField: string },
): TimelineItem[] {
  const amountOf = new Map<string, number>()
  for (const row of amounts?.rows ?? []) {
    const code = plainText(row[amounts!.codeField])
    const value = finite(row[amounts!.amountField])
    if (code && value !== null) amountOf.set(code, value)
  }
  const seen = new Set<string>()
  const items: TimelineItem[] = []
  for (const row of rows) {
    const code = plainText(row[fields.code])
    if (!code || seen.has(code)) continue
    seen.add(code)
    const name = plainText(row[fields.name])
    items.push({
      code,
      name,
      time: clockAt(row[fields.time], zone),
      streak: fields.streak ? streakOf(row[fields.streak]) : null,
      themes: splitThemes(fields.themes ? row[fields.themes] : ''),
      amount: amountOf.get(code) ?? null,
      board: boardOf(code, name),
    })
  }
  return items
}

export type ThemeFields = {
  /** 题材名的字段（题材表）。 */
  theme: string
  /** 涨停家数的字段（题材表）；不给就数成员。 */
  count?: string
  /** 最高板的字段（题材表）；不给就取成员里最高的。 */
  highest?: string
}

export type MemberFields = {
  code: string
  name: string
  time: string
  streak?: string
  /** 涨停原因，多个题材用「+」连：成员按它归到题材，龙头的这一句当催化。 */
  reasons: string
}

/**
 * 题材卡：每个题材一张，成员是涨停原因里带这个题材的票（按首封早到晚），催化一句取成员里龙头（连板最高，同高首封最早）的涨停原因，
 * 来源由调用方给（取这张表的来源）。题材表给的家数、最高板照用；题材表没有的成员写空成员，不凑。
 */
/** 卡的数据另带这张卡成员里最强的几天几板（#3004，板数最多、同板数天数最少的那只）；成员都没有是 null。 */
export type PoolThemeCard = ThemeCardData & { bestWindow: { window: LimitWindow; name: string } | null }

/** 题材卡成员另带的几样（按代码）：成交额与分时（#2470）、几天几板（#3004，没有是 null）。 */
export type MemberExtras = { amount: number | null; spark: readonly number[] | null; window?: LimitWindow | null }

export function themeCardsOf(
  themes: readonly TableRow[],
  members: readonly TableRow[],
  fields: ThemeFields,
  memberFields: MemberFields,
  zone: DisplayZone,
  source?: string,
  /** 成员另带的几样，按代码：给了才画成交额条与迷你线；带几天几板的，卡头补最强的那个。 */
  extras?: ReadonlyMap<string, MemberExtras>,
): PoolThemeCard[] {
  const byTheme = new Map<string, TableRow[]>()
  for (const row of members)
    for (const theme of splitThemes(row[memberFields.reasons])) byTheme.set(theme, [...(byTheme.get(theme) ?? []), row])
  const sealedAt = (row: TableRow) => finite(row[memberFields.time]) ?? Number.POSITIVE_INFINITY
  return themes.flatMap((row): PoolThemeCard[] => {
    const key = plainText(row[fields.theme])
    if (!key) return []
    const rows = [...(byTheme.get(key) ?? [])].sort((a, b) => sealedAt(a) - sealedAt(b))
    const leader = [...rows].sort(
      (a, b) =>
        streakBoards(memberFields.streak ? b[memberFields.streak] : null) -
          streakBoards(memberFields.streak ? a[memberFields.streak] : null) || sealedAt(a) - sealedAt(b),
    )[0]
    const reasons = leader ? plainText(leader[memberFields.reasons]) : ''
    const windows = rows.flatMap((member) => {
      const window = extras?.get(plainText(member[memberFields.code]))?.window
      return window ? [{ window, name: plainText(member[memberFields.name]) }] : []
    })
    const bestWindow =
      windows.length === 0
        ? null
        : windows.reduce((best, item) =>
            (windowSortKey(item.window) ?? 0) > (windowSortKey(best.window) ?? 0) ? item : best,
          )
    return [
      {
        key,
        name: key,
        ...(fields.count ? { limitUpCount: finite(row[fields.count]) } : {}),
        ...(fields.highest ? { highestBoard: finite(row[fields.highest]) } : {}),
        catalyst: reasons ? { text: reasons, ...(source ? { source } : {}) } : null,
        ...(extras ? { amount: memberAmount(rows, memberFields.code, extras) } : {}),
        members: rows.map((member) => {
          const code = plainText(member[memberFields.code])
          return {
            code,
            name: plainText(member[memberFields.name]),
            time: clockAt(member[memberFields.time], zone),
            // 成员行的徽标照旧写连板：试过写几天几板（「4天3板」），卡宽 220px 时徽标变宽把名称挤成「模…」（2026-12-23 在浏览器里看到），
            // 几天几板只在卡头补最强的那个。
            streak: memberFields.streak ? streakOf(member[memberFields.streak]) : null,
            ...(extras ? { spark: extras.get(code)?.spark ?? null } : {}),
          }
        }),
        bestWindow,
      },
    ]
  })
}

/** 一行的几天几板（statDays、statCount 两列，cn.ladder 的口径）；缺一个或不是正数是 null。 */
export function windowOfRow(row: TableRow): LimitWindow | null {
  const days = finite(isStaleValue(row.statDays) ? row.statDays.value : row.statDays)
  const boards = finite(isStaleValue(row.statCount) ? row.statCount.value : row.statCount)
  return days !== null && boards !== null && days >= 1 && boards >= 1 && boards <= days ? { days, boards } : null
}

/** 题材的成交额 = 卡里涨停成员的成交额之和（不是这个题材全部成分股的）；一个成员都没有成交额是 null（卡上写「—」），不拿 0 顶。 */
function memberAmount(
  rows: readonly TableRow[],
  codeField: string,
  extras: ReadonlyMap<string, MemberExtras>,
): number | null {
  const amounts = rows.flatMap((row) => {
    const amount = extras.get(plainText(row[codeField]))?.amount
    return typeof amount === 'number' && Number.isFinite(amount) ? [amount] : []
  })
  return amounts.length === 0 ? null : amounts.reduce((sum, amount) => sum + amount, 0)
}

/** 取不到的原因（给件的悬停）：停住的值取最后一次的数；取不到的值带原因文字，没有原因写空。 */
export function valueOf(
  value: unknown,
  reason: (problem: unknown) => string,
): { value: number | null; reason?: string } {
  const raw = isStaleValue(value) ? value.value : value
  if (isUnavailable(raw)) return { value: null, reason: reason(raw.unavailable) }
  return { value: finite(raw) }
}

/**
 * 几个值里第一个停住的说明（决策记录 0037）：field 给的 { stale, value }，或 query、transform 给的停住的表。
 * A 股件的数各取自几张表，件按最后一次的数画，这一行写停在什么时候、为什么（#2874）。
 */
export function staleIn(values: readonly unknown[]): Stale | undefined {
  for (const value of values) {
    const stale = isStaleValue(value) ? value.stale : staleOf(value)
    if (stale) return stale
  }
  return undefined
}
