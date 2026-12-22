// SPDX-License-Identifier: AGPL-3.0-only
import {
  CN_FORMULA_IDS,
  CN_FORMULAS,
  cnFormulaById,
  type CnFormulaGroup,
  type CnFormulaOp,
} from '@katanaview/market/cn-formulas'
import { plainText } from './format'
import type { TableRow } from './table-rows'

// 「选股公式」的界面模型（#2733，复盘吧 Z94、tick-stock-panel S03 策略卡片与策略池、S09「全部」合并结果）：
// 由 cn.formulaCounts 出卡片（今日命中、比上一交易日、近 20 日走势），由 cn.formulaHits 出合并表（一票一行、命中了哪几条、为什么命中）。
// 策略池（显示哪些公式）、盯着、点卡片筛单条、本机阈值都存在工具的参数里（面板设置，只在本机）。纯函数，不碰 DOM 与数据源。

export type FormulaCard = {
  id: string
  group: CnFormulaGroup
  /** 今天命中几只；那天没有存档是 null。 */
  hits: number | null
  /** 比上一个交易日多几只（可负）；任一天没数是 null。 */
  delta: number | null
  /** 判得了的只数（日线够根数的）。 */
  judged: number
  /** 近 20 个交易日每天的命中只数（从早到晚），没存档的日子 null。 */
  history: (number | null)[]
  dates: string[]
  watched: boolean
  /** 改过阈值（跟默认不一样）。 */
  tuned: boolean
}

/** 这次扫描的汇总（命中数表里每行都带，取第一行）：扫了几只、算了几毫秒。 */
export function scanInfo(rows: readonly TableRow[]): { scanned: number | null; elapsedMs: number | null } {
  return { scanned: num(rows[0]?.scanned), elapsedMs: num(rows[0]?.elapsedMs) }
}

export type FormulaCondition = {
  id: string
  left: number | null
  op: CnFormulaOp
  right: number | null
  pass: boolean | null
  param?: string
}

export type FormulaHitRow = {
  symbol: string
  code: string
  name: string
  board: string | null
  st: boolean
  last: number | null
  /** 当天涨跌幅，小数（query 已把 % 换成小数）。 */
  change: number | null
  /** 命中的公式（只算策略池里的，按公式库次序）。 */
  hits: string[]
  /** 其中前一个交易日没命中的。 */
  fresh: string[]
  /** 「盯着」的公式里新命中的。 */
  watchedFresh: string[]
  /** 每条命中公式的条件读数。 */
  detail: Readonly<Record<string, FormulaCondition[]>>
  endDate: string
  volumeRatio: number | null
  /** 近 5 个交易日涨幅，小数。 */
  change5: number | null
  streak: number
  amount: number | null
  /** 最近的日 K（前复权到当天的价位），从早到晚；最后一根就是 endDate。 */
  bars: FormulaBar[]
  barsFrom: string
}

export type FormulaBar = { open: number; high: number; low: number; close: number; volume: number }
export type FormulaSort = 'hits' | 'change' | 'volumeRatio' | 'change5' | 'amount'

/** 服务给的「开,高,低,收,量;…」→ 日 K；有一项不是正数的那根丢掉（不画成 0）。 */
export function parseBars(value: unknown): FormulaBar[] {
  const text = plainText(value)
  if (!text) return []
  return text.split(';').flatMap((item): FormulaBar[] => {
    const [open, high, low, close, volume] = item.split(',').map(Number)
    if (![open, high, low, close].every((n) => Number.isFinite(n) && n > 0)) return []
    return [{ open, high, low, close, volume: Number.isFinite(volume) && volume >= 0 ? volume : 0 }]
  })
}

/** n 日简单均线，跟输入一样长；前 n − 1 根是 null（不够天数不画）。 */
export function movingAverage(values: readonly number[], n: number): (number | null)[] {
  let sum = 0
  return values.map((value, at) => {
    sum += value
    if (at >= n) sum -= values[at - n]
    return at >= n - 1 ? sum / n : null
  })
}

/** 合并表与卡片的次序：hits 是命中条数（再按盯着的新命中、代码）；其余按那一列从大到小，没有数的排最后。 */
export function sortFormulaRows(rows: readonly FormulaHitRow[], by: FormulaSort): FormulaHitRow[] {
  if (by === 'hits') return [...rows]
  const value = (row: FormulaHitRow) => (by === 'change' ? row.change : row[by])
  return [...rows].sort((a, b) => {
    const x = value(a)
    const y = value(b)
    if (x === null || y === null) return x === null ? (y === null ? 0 : 1) : -1
    return y - x
  })
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const known = new Set(CN_FORMULA_IDS)

/** 逗号分隔的公式编号 → 认得的编号（去重，按公式库次序）。 */
export function formulaList(value: unknown): string[] {
  const picked = new Set(
    plainText(value)
      .split(',')
      .map((item) => item.trim()),
  )
  return CN_FORMULA_IDS.filter((id) => picked.has(id))
}

export const listText = (ids: Iterable<string>): string => formulaList([...ids].join(',')).join(',')

/** 本机阈值（JSON 文本）→ { 公式: { 阈值名: 数 } }；写坏的当没改。 */
export function formulaSettings(value: unknown): Record<string, Record<string, number>> {
  try {
    const parsed: unknown = JSON.parse(plainText(value) || '{}')
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
    const out: Record<string, Record<string, number>> = {}
    for (const [id, item] of Object.entries(parsed)) {
      if (!known.has(id) || typeof item !== 'object' || item === null) continue
      const values = Object.entries(item).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]),
      )
      if (values.length > 0) out[id] = Object.fromEntries(values)
    }
    return out
  } catch {
    return {}
  }
}

/** 改一条公式的阈值：跟默认一样的不写（JSON 越短越好、换了默认值也跟着走）；整条都是默认就去掉这条。 */
export function withFormulaParams(
  settings: Readonly<Record<string, Record<string, number>>>,
  id: string,
  values: Readonly<Record<string, number>>,
): string {
  const formula = cnFormulaById(id)
  const next: Record<string, Record<string, number>> = { ...settings }
  const changed = Object.fromEntries(
    (formula?.params ?? [])
      .filter((item) => typeof values[item.key] === 'number' && values[item.key] !== item.default)
      .map((item) => [item.key, Math.min(item.max, Math.max(item.min, values[item.key]))]),
  )
  if (Object.keys(changed).length > 0) next[id] = changed
  else delete next[id]
  return Object.keys(next).length > 0 ? JSON.stringify(next) : ''
}

/** 一条公式实际用的阈值（默认叠本机改过的）。 */
export function paramsOf(settings: Readonly<Record<string, Record<string, number>>>, id: string) {
  const formula = cnFormulaById(id)
  return Object.fromEntries(
    (formula?.params ?? []).map((item) => {
      const given = settings[id]?.[item.key]
      return [item.key, typeof given === 'number' ? Math.min(item.max, Math.max(item.min, given)) : item.default]
    }),
  )
}

/** 卡片：按公式库次序，只出策略池里的（hidden 是从池里拿掉的）。 */
export function formulaCards(
  rows: readonly TableRow[],
  options: { hidden: readonly string[]; watch: readonly string[]; settings: Readonly<Record<string, unknown>> },
): FormulaCard[] {
  const byId = new Map(rows.map((row) => [plainText(row.formula), row]))
  return CN_FORMULAS.filter((formula) => !options.hidden.includes(formula.id)).map((formula) => {
    const row = byId.get(formula.id)
    const hits = num(row?.hits)
    const prev = num(row?.prevHits)
    const history = plainText(row?.history)
    return {
      id: formula.id,
      group: formula.group,
      hits,
      delta: hits !== null && prev !== null ? hits - prev : null,
      judged: num(row?.judged) ?? 0,
      history: history ? history.split(',').map((item) => (item === '' ? null : Number(item))) : [],
      dates: plainText(row?.historyDates).split(',').filter(Boolean),
      watched: options.watch.includes(formula.id),
      tuned: options.settings[formula.id] !== undefined,
    }
  })
}

/** 这条公式在 before 之前（不含）最近一次有命中的交易日与只数；近 20 日都没有是 null。 */
export function lastHitDay(card: FormulaCard, before: string): { date: string; hits: number } | null {
  for (let at = card.history.length - 1; at >= 0; at--) {
    const hits = card.history[at]
    const date = card.dates[at]
    if (date && date < before && hits !== null && hits > 0) return { date, hits }
  }
  return null
}

/** 条件清单里的一项：单条，或同一个量的下限与上限合成的一个区间（「1 ≤ 断板天数 ≤ 2」）。 */
export type RangeItem<T> = { kind: 'one'; item: T } | { kind: 'range'; lower: T; upper: T }

const isLower = (op: CnFormulaOp) => op === '>' || op === '>='
/**
 * 同一个量（key 一样）一条是下限（> / ≥）、一条是上限（< / ≤）时合成一项区间，放在先出现的那条的位置；别的照原样。
 * 「为什么命中」与「条件与阈值」用：断板天数 ≥ 1 与 ≤ 2、距最近一次涨停 ≤ 10 与 ≥ 3、MA20 斜率 ≥ 1% 与 ≤ 6% 各读成一行。
 * key 是 null 的不参与（两个读数相比的整句条件）。
 */
export function pairRanges<T>(
  items: readonly T[],
  key: (item: T) => string | null,
  op: (item: T) => CnFormulaOp,
): RangeItem<T>[] {
  const used = new Set<number>()
  const out: RangeItem<T>[] = []
  for (const [at, item] of items.entries()) {
    if (used.has(at)) continue
    const name = key(item)
    const mate =
      name === null
        ? -1
        : items.findIndex(
            (other, j) => j > at && !used.has(j) && key(other) === name && isLower(op(other)) !== isLower(op(item)),
          )
    if (mate < 0) {
      out.push({ kind: 'one', item })
      continue
    }
    used.add(mate)
    const [lower, upper] = isLower(op(item)) ? [item, items[mate]] : [items[mate], item]
    out.push({ kind: 'range', lower, upper })
  }
  return out
}

function conditionsOf(value: unknown): FormulaCondition[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item): FormulaCondition[] => {
    if (!Array.isArray(item) || typeof item[0] !== 'string') return []
    const [id, left, op, right, pass, param] = item as unknown[]
    return [
      {
        id: id as string,
        left: num(left),
        op: op === '>' || op === '>=' || op === '<' || op === '<=' ? op : '>=',
        right: num(right),
        pass: typeof pass === 'boolean' ? pass : null,
        ...(typeof param === 'string' ? { param } : {}),
      },
    ]
  })
}

function detailOf(value: unknown): Record<string, FormulaCondition[]> {
  try {
    const parsed: unknown = JSON.parse(plainText(value) || '{}')
    if (typeof parsed !== 'object' || parsed === null) return {}
    return Object.fromEntries(Object.entries(parsed).map(([id, list]) => [id, conditionsOf(list)]))
  } catch {
    return {}
  }
}

/**
 * 合并表的行：只算策略池里的公式（池里一条都没命中的票不出）；focus 给了只留命中那一条的票。
 * 按命中条数从多到少（多条同时命中 = 共振在上），一样多的按「盯着的新命中」在前，再按代码。
 */
export function formulaRows(
  rows: readonly TableRow[],
  options: { hidden: readonly string[]; watch: readonly string[]; focus: string | null },
): FormulaHitRow[] {
  const out: FormulaHitRow[] = []
  for (const row of rows) {
    const hits = formulaList(row.hits).filter((id) => !options.hidden.includes(id))
    if (hits.length === 0) continue
    if (options.focus && !hits.includes(options.focus)) continue
    const fresh = formulaList(row.newHits).filter((id) => hits.includes(id))
    const symbol = plainText(row.symbol)
    out.push({
      symbol,
      code: symbol.split('.')[0] ?? symbol,
      name: plainText(row.name) || symbol,
      board: typeof row.board === 'string' ? row.board : null,
      st: row.st === true,
      last: num(row.last),
      change: num(row.changePercent),
      hits,
      fresh,
      watchedFresh: fresh.filter((id) => options.watch.includes(id)),
      detail: detailOf(row.detail),
      endDate: plainText(row.endDate),
      volumeRatio: num(row.volumeRatio),
      change5: num(row.change5),
      streak: num(row.streak) ?? 0,
      amount: num(row.amount),
      bars: parseBars(row.bars),
      barsFrom: plainText(row.barsFrom),
    })
  }
  return out.sort(
    (a, b) =>
      b.hits.length - a.hits.length ||
      b.watchedFresh.length - a.watchedFresh.length ||
      (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0),
  )
}

/** 范围：filtered 排除 ST 与北交所。服务已经按参数筛过；这里只给「几只」的汇总用。 */
export const resonance = (rows: readonly FormulaHitRow[]): number => rows.filter((row) => row.hits.length >= 2).length
