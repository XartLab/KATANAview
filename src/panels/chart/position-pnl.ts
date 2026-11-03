// SPDX-License-Identifier: AGPL-3.0-only
import { msg, plural, t } from '@lingui/core/macro'
import { D, dec, formatSignedMoney, parseDec, ZERO, type Dec } from '@katanaview/ledger'
import type { Text } from '../../i18n/text'

// 图上持仓线与止盈止损线上的盈亏文字（#349）：金额 / 跳数 / 百分比三选一，照 TradingView 图表设置 › Trading › Profit and loss value
// （2026-10-17 TradingView Paper Trading 实测：持仓、括号单各有一个 Money / Ticks / % 下拉）。
// 金额是台账算的浮动盈亏（合约乘数、反向合约都在里面），写法同全应用（src/ledger/format.ts：计价币种的位数、千分位、真正的减号，#336）；跳数和百分比只看价差：跳数 = 价差 ÷ 最小价位，百分比 = 价差 ÷ 开仓均价，
// 多头价涨为正、空头价跌为正。百分比的口径（按开仓均价、不乘杠杆）TradingView 原文待核对。

export type PnlUnit = 'money' | 'ticks' | 'percent'
export const PNL_UNITS: readonly (readonly [PnlUnit, Text])[] = [
  ['money', msg`金额`],
  ['ticks', msg`跳数`],
  ['percent', msg`百分比`],
]
export const isPnlUnit = (value: unknown): value is PnlUnit =>
  value === 'money' || value === 'ticks' || value === 'percent'

export type PnlText = { text: string; tone: 'up' | 'down' | null }
export const NO_PNL: PnlText = { text: '—', tone: null }

/** 带符号、千分位、至少保留 minDp 位小数（TradingView 的盈亏总是 −0.10 这样写满）；最多 maxDp 位。 */
function signed(value: Dec, minDp: number, maxDp: number): string {
  const places = Math.min(maxDp, Math.max(minDp, value.decimalPlaces() ?? 0))
  const text = value.toFormat(places, D.ROUND_HALF_EVEN)
  return text.startsWith('-') ? `−${text.slice(1)}` : value.gt(0) ? `+${text}` : text
}

const toneOf = (value: Dec): PnlText['tone'] => (value.isZero() ? null : value.gt(0) ? 'up' : 'down')

/**
 * 一条盈亏的文字。qty 是有符号的持仓数量；price 是现价（或止盈止损要成交的价）；money 是台账算出的这个价上的浮动盈亏
 * （没有行情 / 算不出是 null）；tick 是最小价位（0 或没有是 null，跳数写「—」，不猜）。
 */
export function pnlText(
  unit: PnlUnit,
  input: {
    qty: string
    avgPrice: string | null
    price: string | null
    money: { amount: string; currency: string } | null
    tick: string | null
  },
): PnlText {
  const qty = dec(input.qty)
  if (unit === 'money') {
    if (!input.money) return NO_PNL
    const amount = dec(input.money.amount)
    return { text: `${formatSignedMoney(amount, input.money.currency)} ${input.money.currency}`, tone: toneOf(amount) }
  }
  const avg = input.avgPrice === null ? null : parseDec(input.avgPrice)
  const price = input.price === null ? null : parseDec(input.price)
  if (!avg || !price || qty.isZero() || !avg.gt(0)) return NO_PNL
  const move = price.minus(avg).times(qty.gt(0) ? 1 : -1)
  if (unit === 'ticks') {
    const tick = input.tick === null ? null : parseDec(input.tick)
    if (!tick || !tick.gt(0)) return NO_PNL
    const ticks = move.div(tick)
    return { text: t`${plural(ticks.abs().toNumber(), { other: `${signed(ticks, 0, 1)} 跳` })}`, tone: toneOf(ticks) }
  }
  const percent = move.div(avg).times(100)
  return { text: `${signed(percent.isZero() ? ZERO : percent, 2, 2)}%`, tone: toneOf(percent) }
}
