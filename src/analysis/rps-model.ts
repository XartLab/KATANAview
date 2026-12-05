// SPDX-License-Identifier: AGPL-3.0-only
import { previousTradingDay } from '@katanaview/market/rules'
import { CN_RPS_POOL_DAYS } from '@katanaview/market/wire/cn/history'
import { plainText } from './format'
import type { TableRow } from './table-rows'

// 「RPS 强度」的界面模型（#2674，复盘吧 Z62 / Z96，84x.cn/t/rps）：由 cn.rps 的一张表算在不在池、池回溯、连续在池天数、情绪数据表，
// 和复制、导出的文字。纯函数，不碰 DOM 与数据源。
// 口径：每只票的 redHistory 是服务按所选阈值套逐日写的「几条线红」（0–3，判不了是「-」，市场包 wire/cn/history.ts）；
// 「在池」= 那天红线数 ≥ 档位（三线红要 3、双线红要 2、一线红要 1），所以双线红的池包含三线红的票，情绪表的家数也按「≥」数。
// 判不了的那天就是没有数：不在池、也不算出池，连续天数数到它停下（写「5+」：再往前那天缺数，可能更长），不拿 0 充数、不插值。

export type RpsShow = 'pool' | 'new' | 'out'
export type RpsListed = 'yes' | 'no' | 'unknown'

export type RpsParams = {
  /** 几条线红才算在池：1、2、3。 */
  need: 1 | 2 | 3
  show: RpsShow
  /** 价格位置至少多少（%）；0 不筛。 */
  position: number
  /** filtered：排除 ST 与北交所。 */
  scope: 'filtered' | 'all'
  /** 上市满 365 日：any 不筛，其余只留这一种判法。 */
  listed: 'any' | RpsListed
  /** 池回溯看几天（含当天）。 */
  days: number
  view: 'stocks' | 'mood'
}

/** 池回溯的可选天数。依据：复盘吧 Z96 写「池回溯 30 个交易日」（30 是上限也是默认）；10、20 是我们加的短看法，等分 30。 */
export const RPS_DAY_CHOICES = [10, 20, CN_RPS_POOL_DAYS] as const

const pickOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback

/** 数据模型里的参数（Select 写的是字符串）→ 模型参数；认不出的回默认。 */
export function rpsParams(raw: unknown): RpsParams {
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const need = Number(value.need)
  const days = Number(value.days)
  const position = Number(value.position)
  return {
    need: need === 1 || need === 2 ? need : 3,
    show: pickOf(value.show, ['pool', 'new', 'out'], 'pool'),
    position: Number.isFinite(position) && position > 0 ? Math.min(100, position) : 0,
    scope: value.scope === 'all' ? 'all' : 'filtered',
    listed: pickOf(value.listed, ['any', 'yes', 'no', 'unknown'], 'any'),
    days: (RPS_DAY_CHOICES as readonly number[]).includes(days) ? days : CN_RPS_POOL_DAYS,
    view: value.view === 'mood' ? 'mood' : 'stocks',
  }
}

/** redHistory 的一串字 → 每天的红线数（null 是那天判不了）。不是字符串（来源没给）是空数组：没有回溯，不是全天缺数。 */
export function redDays(value: unknown): (number | null)[] {
  if (typeof value !== 'string') return []
  return Array.from(value, (char) => (char >= '0' && char <= '3' ? Number(char) : null))
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const listedOf = (value: unknown): RpsListed => (value === 'yes' || value === 'no' ? value : 'unknown')

/** 范围与上市满一年的筛（情绪表也按它数）：ST 按今天的简称认，同复盘吧的「排除 ST 与北交所」。 */
function inScope(row: TableRow, params: RpsParams): boolean {
  if (params.scope === 'filtered' && (row.st === true || row.board === 'bse')) return false
  return params.listed === 'any' || listedOf(row.listed365) === params.listed
}

/** 一行加上算出来的列：在池、昨天在不在、池回溯的格子、连续与近 N 日在池天数。 */
export type RpsStockRow = TableRow & {
  red: number | null
  inPool: boolean
  /** 前一个交易日在不在池；那天判不了是 null。 */
  wasIn: boolean | null
  /** 近 N 天每天一个字：1 在池、0 不在、- 判不了（从早到晚，最后一个是当天）。DataTable 的 dayStrip 列画它。 */
  strip: string
  /** 连到今天的在池天数；今天不在池是 0。 */
  streak: number
  /** 「+」：数到一天判不了（或回溯的头）就停了，实际可能更长；没停在缺数上是空串。 */
  streakMark: string
  /** 近 N 天里在池的天数（判不了的天不算）。 */
  daysIn: number
  /** 近 N 天里判不了的天数。 */
  daysMissing: number
  listed: RpsListed
  /** 六位代码（symbol 去掉交易所后缀）：板块标按它认创业板、科创板、北交所。 */
  code: string
  score: number
}

function withPool(row: TableRow, params: RpsParams): RpsStockRow {
  const days = redDays(row.redHistory)
  const today = days.at(-1) ?? null
  const before = days.length >= 2 ? (days.at(-2) ?? null) : null
  const recent = days.slice(-params.days)
  let streak = 0
  let cut = false
  for (let at = days.length - 1; at >= 0; at--) {
    const red = days[at]
    if (red === null) {
      cut = streak > 0
      break
    }
    if (red < params.need) break
    streak++
    if (at === 0) cut = true
  }
  return {
    ...row,
    red: today,
    inPool: today !== null && today >= params.need,
    wasIn: before === null ? null : before >= params.need,
    strip: recent.map((red) => (red === null ? '-' : red >= params.need ? '1' : '0')).join(''),
    streak,
    streakMark: cut ? '+' : '',
    daysIn: recent.filter((red) => red !== null && red >= params.need).length,
    daysMissing: recent.filter((red) => red === null).length,
    listed: listedOf(row.listed365),
    code: plainText(row.symbol).split('.')[0] ?? '',
    score: (num(row.rps50) ?? 0) + (num(row.rps120) ?? 0) + (num(row.rps250) ?? 0),
  }
}

/** 全部票加上算出来的列（不筛）：导出用的就是它。按三条线 RPS 之和从高到低。 */
export function rpsAllRows(rows: readonly TableRow[], params: RpsParams): RpsStockRow[] {
  return rows.map((row) => withPool(row, params)).sort((a, b) => b.score - a.score)
}

/** 当前视图里的票：显示（在池 / 今日新入池 / 今日出池）、范围、价格位置、上市满一年都筛过，排好序。复制用的是它（不受显示行数影响）。 */
export function rpsStockRows(rows: readonly TableRow[], params: RpsParams): RpsStockRow[] {
  return rpsAllRows(rows, params).filter((row) => {
    if (!inScope(row, params)) return false
    if (params.position > 0) {
      const position = num(row.pricePosition)
      if (position === null || position < params.position / 100) return false
    }
    if (params.show === 'pool') return row.inPool
    if (params.show === 'new') return row.inPool && row.wasIn === false
    return row.wasIn === true && row.red !== null && !row.inPool
  })
}

/** 情绪数据表的一天：家数按「≥ k 条线红」数；那天一只票都判不了是 null（不写 0）。 */
export type RpsMoodRow = {
  date: string
  red3: number | null
  red2: number | null
  red1: number | null
  /** 当前档位的池子有多大（同 red1 / red2 / red3 里对应的那一列）：趋势线画它。 */
  pool: number | null
  enter: number | null
  exit: number | null
  /** 那天有数的票数（读者判断样本）。 */
  known: number | null
}

/**
 * 逐日的 RPS 情绪：最近 N 个交易日（新的在前），每天三线红 / 双线红 / 一线红家数、按当前档位的新入池与出池家数。
 * 范围与上市满一年照筛（同个股视图），价格位置不筛（那是今天的读数，不是往日的）。
 * 日期由数据的终点往回数 A 股交易日（市场包的交易日历，同服务存档的日历）；redHistory 最早那一天只当「前一天」用，不出行。
 */
export function rpsMoodRows(rows: readonly TableRow[], params: RpsParams): RpsMoodRow[] {
  const scoped = rows.filter((row) => inScope(row, params)).map((row) => redDays(row.redHistory))
  const length = Math.max(0, ...scoped.map((days) => days.length))
  const end = rows.map((row) => plainText(row.endDate)).find((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
  if (length < 2 || !end) return []
  const dates: string[] = [end]
  while (dates.length < length) dates.unshift(previousTradingDay(dates[0]!, 'cn'))
  const out: RpsMoodRow[] = []
  for (let at = length - 1; at >= Math.max(1, length - params.days); at--) {
    let known = 0
    const atLeast = [0, 0, 0, 0]
    let enter = 0
    let exit = 0
    for (const days of scoped) {
      // 各票的串一样长（同一张表），短的按右对齐（终点对齐）。
      const shift = length - days.length
      const red = days[at - shift] ?? null
      const before = days[at - 1 - shift] ?? null
      if (red === null) continue
      known++
      for (let k = 1; k <= red; k++) atLeast[k]!++
      if (before === null) continue
      if (red >= params.need && before < params.need) enter++
      if (red < params.need && before >= params.need) exit++
    }
    const none = known === 0
    out.push({
      date: dates[at]!,
      red3: none ? null : atLeast[3]!,
      red2: none ? null : atLeast[2]!,
      red1: none ? null : atLeast[1]!,
      pool: none ? null : atLeast[params.need]!,
      enter: none ? null : enter,
      exit: none ? null : exit,
      known: none ? null : known,
    })
  }
  return out
}

/** 复制与导出的一张表：表头与一行行的字。 */
export type RpsSheet = { header: string[]; lines: string[][] }

const cell = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return ''
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  if (typeof value === 'boolean') return value ? '1' : '0'
  return plainText(value)
}

/** 一列：表头写什么、这一行取什么（取原值：复制与导出写数本身，不写屏幕上的缩写）。 */
export type RpsSheetColumn<R> = { label: string; value: (row: R) => unknown }

export function rpsSheet<R>(columns: readonly RpsSheetColumn<R>[], rows: readonly R[]): RpsSheet {
  return {
    header: columns.map((column) => column.label),
    lines: rows.map((row) => columns.map((column) => cell(column.value(row)))),
  }
}

/** 复制到剪贴板：制表符分列，粘进表格软件正好分开；格子里的换行、制表符换成空格。 */
export function sheetTsv(sheet: RpsSheet): string {
  const clean = (text: string) => text.replace(/[\t\r\n]+/g, ' ')
  return [sheet.header, ...sheet.lines].map((line) => line.map(clean).join('\t')).join('\n')
}

/**
 * 导出 CSV：带 BOM（Excel 按 UTF-8 认中文）；含逗号、引号、换行的格子加引号；以 = + - @ 开头的文字前面加一个单引号，
 * 免得表格软件当公式执行（OWASP「CSV Injection」的做法）。负数（-3.2）是数，不加。
 */
export function sheetCsv(sheet: RpsSheet): string {
  const guard = (text: string) => (/^[=+\-@]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text) ? `'${text}` : text)
  const quote = (text: string) => (/[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text)
  return `﻿${[sheet.header, ...sheet.lines].map((line) => line.map((text) => quote(guard(text))).join(',')).join('\r\n')}\r\n`
}
