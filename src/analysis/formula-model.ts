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
