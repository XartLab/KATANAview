// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { frameLabel } from '@katanaview/market/frames'
import { translateText } from '../../i18n/translate-message'
import { formatSignedMoney, tripExcursion, type Excursion, type InstrumentSpec, type Trip } from '@katanaview/ledger'
import { pnlClass } from '../ledger-tables/journal-view'
import type { TripPrices } from './trip-prices'

// 最大浮亏 / 最大浮盈（#578）：行情 → ledger 的 tripExcursion（不另算一套）→ 页面上写什么。纯函数。「交易」表的两列和单笔页的两格共用。
// 摆法照 TradingView 策略测试器的 List of trades：每笔一行，带 Run-up 和 Drawdown 两列，金额一行、下面小字百分比
// （2026-10-23 读自 docs/parity/tradingview.md 第 8.6 节第 1 行；帮助页 https://www.tradingview.com/support/solutions/43000681748-list-of-trades-run-up/ 2026-10-23 读到：策略报告的交易列表里有「Favorable excursion」列（Run-up，开仓价到持仓期最高价的差，另有百分比），Drawdown 一侧的页面「Adverse excursion」没读；列的上下两行摆法、点一笔主图滚过去的行为页面没写，待核对）。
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
    frame: prices.kind === 'bars' ? translateText(frameLabel(prices.frame)) : null,
  }
}

/** 数据来源一行：逐笔，或「按 K 线，偏宽」。 */
export function basisText(state: Extract<ExcursionState, { kind: 'ready' }>): string {
  if (state.basis === 'ticks') return t`按逐笔算`
  return t`按 K 线，偏宽（${state.frame ?? ''} K 线，最高最低价分不出先后）`
}

/** 同一份行情、同一笔，两格各算一次太浪费（逐笔可能有几万个点）：按行情对象和这一笔记着算好的。 */
const computed = new WeakMap<object, WeakMap<Trip, { spec: unknown; state: ExcursionState }>>()

export function cachedExcursionState(
  trip: Trip,
  spec: Pick<InstrumentSpec, 'kind' | 'contractSize'> | undefined,
  prices: TripPrices,
): ExcursionState {
  let byTrip = computed.get(prices)
  if (!byTrip) computed.set(prices, (byTrip = new WeakMap()))
  const hit = byTrip.get(trip)
  if (hit && hit.spec === spec) return hit.state
  const state = excursionState(trip, spec, prices)
  byTrip.set(trip, { spec, state })
  return state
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

export type ExcursionKind = 'mae' | 'mfe'

/** 表格里一格的两行：金额，和下面的小字（百分比；按 K 线算的后面标「偏宽」）。 */
export function excursionLines(
  state: Extract<ExcursionState, { kind: 'ready' }>,
  which: ExcursionKind,
): { amount: string; percent: string; raw: string } {
  const { excursion } = state
  const amount = which === 'mae' ? excursion.mae : excursion.mfe
  const percent = pct(which === 'mae' ? excursion.maePct : excursion.mfePct)
  return {
    amount: formatSignedMoney(amount, excursion.currency),
    percent: state.basis === 'bars' ? t`${percent} 偏宽` : percent,
    raw: amount,
  }
}

/** 复制、导出表格时这一格的字：算出来了写「金额 (百分比)」，偏宽的后面标出来；还没取到、取不到是空。 */
export function excursionPlain(state: ExcursionState | undefined, which: ExcursionKind): string {
  if (state?.kind !== 'ready') return ''
  const { excursion } = state
  const cell =
    which === 'mae'
      ? excursionCell(excursion.mae, excursion.maePct, excursion.currency)
      : excursionCell(excursion.mfe, excursion.mfePct, excursion.currency)
  return state.basis === 'bars' ? `${cell} ${t`偏宽`}` : cell
}

/** 一格的悬停字 / 读屏名：算出来了说明数据来源，取不到说明原因。 */
export function excursionTitle(state: ExcursionState, which: ExcursionKind): string {
  const name = which === 'mae' ? t`最大浮亏` : t`最大浮盈`
  if (state.kind === 'loading') return t`${name}：正在取行情…`
  if (state.kind === 'empty') return t`${name}：${state.text}`
  return t`${name}：${basisText(state)}`
}

/** 单笔页概要里的「最大浮盈」「最大浮亏」两格（先浮盈后浮亏，同 TradingView 的 Run-up、Drawdown）；note 写数据来源或取不到的原因。 */
export function excursionItems(state: ExcursionState) {
  const ready = state.kind === 'ready' ? state : null
  const note =
    state.kind === 'loading'
      ? t`正在取行情…`
      : state.kind === 'empty'
        ? state.text
        : ready
          ? basisText(ready)
          : undefined
  const cell = (which: ExcursionKind) => {
    if (!ready) return '—'
    const { excursion } = ready
    return which === 'mfe'
      ? excursionCell(excursion.mfe, excursion.mfePct, excursion.currency)
      : excursionCell(excursion.mae, excursion.maePct, excursion.currency)
  }
  const tone = (which: ExcursionKind) =>
    ready ? pnlClass(which === 'mfe' ? ready.excursion.mfe : ready.excursion.mae) : undefined
  return [
    { label: t`最大浮盈`, value: cell('mfe'), tone: tone('mfe'), note, test: 'trip-mfe' },
    { label: t`最大浮亏`, value: cell('mae'), tone: tone('mae'), note, test: 'trip-mae' },
  ]
}
