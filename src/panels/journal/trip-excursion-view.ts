// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { frameLabel } from '@katanaview/market'
import { formatSignedMoney, tripExcursion, type Excursion, type InstrumentSpec, type Trip } from '@katanaview/ledger'
import type { TripPrices } from './trip-prices'

// 单笔页的 MAE / MFE（#578）：行情 → ledger 的 tripExcursion（不另算一套）→ 页面上写什么。纯函数。
// 叫法对照（2026-10-23 读 TradingView 帮助中心「List Of Trades: Run-up」，https://www.tradingview.com/support/solutions/43000681748-list-of-trades-run-up/）：
// 它的交易列表里每笔有 Run-up（持仓期间的有利波动，即最大浮盈）和 Drawdown（不利波动，即最大浮亏），那页只给了 Run-up 的例子，Drawdown 的定义没读到；
// 中文界面里的译名没核对。ATAS 的交易统计页：本次没读到，待核对。我们的叫法：最大浮亏（MAE，对 Drawdown）、最大浮盈（MFE，对 Run-up）。
// 口径不同：TradingView 只看开仓价；我们按整笔累计盈亏算（加减仓后按当时的持仓量），见决策记录 0027。

export type ExcursionState =
  | { kind: 'loading' }
  /** 拿不到：界面写「—」和这句原因，不用成交价顶替。 */
  | { kind: 'empty'; text: string }
  | { kind: 'ready'; excursion: Excursion; basis: 'ticks' | 'bars'; frame: string | null }

export function noPricesText(prices: Extract<TripPrices, { kind: 'none' }>): string {
  if (prices.reason === 'no-source') return t`这个品种没有行情源：连上它所在交易所的数据源才能算。不用成交价顶替。`
  if (prices.reason === 'failed') return t`行情没取到（${prices.message ?? ''}）。不用成交价顶替。`
  return t`行情源没有这一笔持仓期间的数据（超出回溯范围）。不用成交价顶替。`
}

export function excursionState(
  trip: Trip,
  spec: Pick<InstrumentSpec, 'kind' | 'contractSize'> | undefined,
  prices: TripPrices,
): ExcursionState {
  if (prices.kind === 'none') return { kind: 'empty', text: noPricesText(prices) }
  if (!spec) return { kind: 'empty', text: t`台账里没有这个品种的合约规格，算不了` }
  const excursion = tripExcursion(trip, spec, prices.points)
  if (!excursion) return { kind: 'empty', text: noPricesText({ kind: 'none', reason: 'no-data' }) }
  return {
    kind: 'ready',
    excursion,
    basis: prices.kind,
    frame: prices.kind === 'bars' ? frameLabel(prices.frame) : null,
  }
}

/** 数据来源一行：逐笔，或「按 K 线，偏宽」。 */
export function basisText(state: Extract<ExcursionState, { kind: 'ready' }>): string {
  if (state.basis === 'ticks') return t`按逐笔算`
  return t`按 K 线，偏宽（${state.frame ?? ''} K 线，最高最低价分不出先后）`
}

const pct = (value: number | null): string => {
  if (value === null) return '—'
  const body = Math.abs(value).toFixed(2)
  return /[1-9]/.test(body) ? `${value < 0 ? '−' : '+'}${body}%` : '0.00%'
}

/** 一格：金额（带币种，千分位）与占开仓成本的百分比。 */
export function excursionCell(amount: string, percent: number | null, currency: string): string {
  return `${formatSignedMoney(amount, currency)} (${pct(percent)})`
}
