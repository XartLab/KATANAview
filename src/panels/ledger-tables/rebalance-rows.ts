// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { translateText } from '../../i18n/translate-message'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { formatPrice, formatQty, D, parseDec } from '@katanaview/ledger'
import type { SortSpec } from '../kit/table/data-table-model'
import type { TargetMode } from '../kit/order/targets'
import type { ActionResult } from '../kit/types'
import { DASH } from './ledger-view'
import type { NoTrade, Rebalance, RebalanceRow, RebalanceTrade, RowState } from './rebalance'

// 再平衡台的显示行（RebalanceDesk 卡）：资产行、「n 项阈值内」折叠行、现金行（永远在底）。
// 排序只排资产行；阈值内的行默认折叠在一行里，点开是子行。文字函数同时给表里的字和复制 / 导出的字。

export type DeskView = {
  mode: TargetMode
  /** 双条的刻度：所有行里最大的权重（小数）；条宽 = 权重 ÷ 刻度，所有行同一把尺。 */
  scale: number
  /** 范围里的账户数（多账户时交易清单写账户分配）。 */
  accounts: number
  /** 改一行的目标：raw 是 null 或空表示去掉这一项。 */
  commit: (instrument: string, raw: string | null) => ActionResult
  /** 拖空心条改权重（百分数）：吸附、其他行按比例缩放都在 applyTargetAction 里。 */
  reweight: (instrument: string, percent: string) => ActionResult
  /** 锁住 / 解锁一项。 */
  lock: (instrument: string, locked: boolean) => ActionResult
}

export type DeskRow =
  | { kind: 'asset'; id: string; level: 1 | 2; row: RebalanceRow; view: DeskView }
  | { kind: 'fold'; id: string; level: 1; count: number; expanded: boolean }
  | { kind: 'cash'; id: string; level: 1; target: number | null; view: DeskView }

export const FOLD_ID = 'fold'
export const CASH_ID = 'cash'

export const codeOf = (instrument: string): string => parseSymbolRef(instrument).code
export const venueOf = (instrument: string): string => translateText(parseSymbolRef(instrument).venue?.name ?? '')

/** 阈值内：有目标、算得出、|漂移| 不超阈值，所以不交易。 */
export const isWithin = (row: RebalanceRow): boolean => row.state === 'ok' && row.inTarget && row.within

function sortKey(row: RebalanceRow, column: string): string | number | undefined {
  switch (column) {
    case 'instrument':
      return row.instrument
    case 'actual':
      return row.actual
    case 'inflight':
      return row.inflight
    case 'projected':
      return row.projected
    case 'targetQty':
      return row.target ?? undefined
    case 'target':
      return row.targetWeight ?? undefined
    case 'delta':
      return row.delta ?? undefined
    case 'drift':
      return row.drift === null ? undefined : Math.abs(row.drift)
    case 'trade':
      return row.trade ? Number(row.trade.value) : undefined
    default:
      return undefined
  }
}

function compare(a: string | number | undefined, b: string | number | undefined): number {
  if (a === undefined || b === undefined) return a === undefined ? (b === undefined ? 0 : 1) : -1
  const left = typeof a === 'number' ? new D(a) : parseDec(a)
  const right = typeof b === 'number' ? new D(b) : parseDec(b)
  if (left && right) return left.comparedTo(right) ?? 0
  return String(a).localeCompare(String(b), 'zh-CN', { numeric: true })
}

/** 没指定排序时按 |漂移| 从大到小。没有值的排最后，升降序都一样。 */
export const DEFAULT_SORT: SortSpec = { id: 'drift', desc: true }

export function sortRows(rows: readonly RebalanceRow[], sort: SortSpec | null): RebalanceRow[] {
  const { id, desc } = sort ?? DEFAULT_SORT
  return [...rows].sort((a, b) => {
    const left = sortKey(a, id)
    const right = sortKey(b, id)
    if (left === undefined || right === undefined) return compare(left, right)
    return desc ? -compare(left, right) : compare(left, right)
  })
}

export function deskRows(
  result: Rebalance,
  options: { sort: SortSpec | null; foldOpen: boolean; view: DeskView; showCash: boolean },
): DeskRow[] {
  const { view } = options
  const sorted = sortRows(result.rows, options.sort)
  const within = sorted.filter(isWithin)
  const rest = sorted.filter((row) => !isWithin(row))
  const rows: DeskRow[] = rest.map((row) => ({ kind: 'asset', id: row.instrument, level: 1, row, view }))
  if (within.length > 0) {
    rows.push({ kind: 'fold', id: FOLD_ID, level: 1, count: within.length, expanded: options.foldOpen })
    if (options.foldOpen)
      for (const row of within) rows.push({ kind: 'asset', id: row.instrument, level: 2, row, view })
  }
  if (options.showCash) rows.push({ kind: 'cash', id: CASH_ID, level: 1, target: result.summary.cashTarget, view })
  return rows
}

/** 双条的刻度：所有行里最大的权重，至少 5%（全是小仓位时条不至于撑满）。 */
export function barScale(rows: readonly RebalanceRow[], cashTarget: number | null): number {
  let top = 0.05
  for (const row of rows)
    for (const value of [row.actualWeight, row.projectedWeight, row.targetWeight])
      if (value !== null) top = Math.max(top, value)
  return Math.max(top, cashTarget ?? 0)
}

// ---- 文字 ----

export const pct = (weight: number | null): string => (weight === null ? DASH : `${(weight * 100).toFixed(1)}%`)

// 权重计划保留用户填写的精度；数量计划的权重由估值换算。
export const targetPct = (row: Pick<RebalanceRow, 'targetWeight' | 'targetItem'>, mode: TargetMode) =>
  mode === 'weights' && row.targetItem !== null ? row.targetItem + '%' : pct(row.targetWeight)

/** 漂移：百分点，带符号（正为超配）。 */
export const driftText = (drift: number | null): string =>
  drift === null ? DASH : `${drift >= 0 ? '+' : '−'}${Math.abs(drift * 100).toFixed(1)}`

/** 行状态的标签与悬停说明；读的时候才取字，切语言跟着变。 */
export function stateTag(state: Exclude<RowState, 'ok'>): { text: string; hint: string } {
  switch (state) {
    case 'noSpec':
      return {
        text: t`无规格`,
        hint: t({ message: '缺品种规格，乘数和币种未知，不出交易', context: 'tooltip' }),
      }
    case 'noQuote':
      return {
        text: t`无行情`,
        hint: t({
          message: '缺行情，接入后再算市值和数量。暂不出交易，不进基数',
          context: 'tooltip',
        }),
      }
    case 'notional':
      return {
        text: t`名义 · 不参与`,
        hint: t({ message: '期货、永续的市值是名义值，这一版不按权重再平衡', context: 'tooltip' }),
      }
    case 'short':
      return {
        text: t`空头 · 不参与`,
        hint: t({ message: '这一版只做多头目标，空头仓位不出交易', context: 'tooltip' }),
      }
    case 'otherCurrency':
      return {
        text: t`币种不同`,
        hint: t({ message: '这个品种的计价币种跟目标组合的不一样，权重不跨币种求和', context: 'tooltip' }),
      }
  }
}

function noTradeText(noTrade: NoTrade): string {
  switch (noTrade) {
    case 'within':
      return t`阈值内 · 不交易`
    case 'lessThanLot':
      return t`不足一手`
    case 'noAvail':
      return t`没有可卖量`
    case 'noBase':
      return t`没有基数 · 仓位市值为 0，换成目标数量`
  }
}

export type TradePart = { text: string; warn?: boolean }

function accountsPart(trade: RebalanceTrade, multi: boolean, places: number | null): string {
  const rest = Number(trade.unallocated) > 0
  if (trade.allocations.length === 0) return multi || rest ? t`待选账户` : ''
  if (trade.allocations.length === 1 && !rest) {
    const only = trade.allocations[0]
    if (only.avail === null) return only.code
    const code = only.code
    const avail = formatQty(only.avail, places)
    return t`${code} 可卖 ${avail}`
  }
  const split = trade.allocations.map((entry) => `${entry.code} ${formatQty(entry.qty, places)}`).join(' · ')
  const unallocated = formatQty(trade.unallocated, places)
  return rest ? t`${split} · 未分配 ${unallocated}` : split
}

/** 交易清单一行一句：`卖 500 @ 246.80 · A 可卖 3,000 · 整手`；组件只拼句子，不算规则。 */
export function tradeParts(row: RebalanceRow, multi: boolean): TradePart[] {
  const trade = row.trade
  if (!trade) {
    if (row.noTrade) {
      const reason = noTradeText(row.noTrade)
      if (!row.unallocated) return [{ text: reason }]
      const qty = formatQty(row.unallocated, row.qtyPlaces)
      return [{ text: t`${reason} · 未分配 ${qty}`, warn: true }]
    }
    if (row.delta !== null && row.state === 'ok') return [{ text: t`已在目标` }]
    return []
  }
  const qty = formatQty(trade.qty, row.qtyPlaces)
  const price = formatPrice(trade.price, row.pricePlaces)
  const parts: TradePart[] = [{ text: trade.side === 'buy' ? t`买 ${qty} @ ${price}` : t`卖 ${qty} @ ${price}` }]
  const who = accountsPart(trade, multi, row.qtyPlaces)
  if (who) parts.push({ text: who })
  parts.push({ text: trade.lot !== null ? t`整手` : t`未取整` })
  if (trade.capped) parts.push({ text: t`受可卖限制` })
  if (trade.limits) {
    const up = formatPrice(trade.limits.up, row.pricePlaces)
    const down = formatPrice(trade.limits.down, row.pricePlaces)
    parts.push({ text: t`涨停 ${up} 跌停 ${down}` })
  }
  if (trade.limit) parts.push({ text: t`可能不成`, warn: true })
  return parts
}

export const tradeText = (row: RebalanceRow, multi: boolean): string =>
  tradeParts(row, multi)
    .map((part) => part.text)
    .join(' · ')
