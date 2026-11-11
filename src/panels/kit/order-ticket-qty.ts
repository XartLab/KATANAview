// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { D, parseDec, type Dec } from '@katanaview/ledger'
import type { Text } from '../../i18n/text'

// 下单面板的数量单位与百分比滑块的纯函数（#1044，#387 第二刀；单位与档位照用户 2026-10-18 的决定）。
// 下单请求里的数量一直是「张」（台账记的单位，名义价值 = 价 × 数量 × 合约面值）；面板上可以换成别的单位输入，
// 提交前换回张并按最小下单量向下取整。换算全程用十进制（决策记录 0014），不经 JS 数字。
// 来源：deepentropy/opentrader 没有这几个单位的换算（它只有按风险反推的数量），这里自己写，没有搬代码。

/** 张、币（或股）、名义价值（计价币）、保证金（计价币，名义价值 ÷ 杠杆）。现货没有张和保证金。 */
export type QtyUnit = 'contract' | 'base' | 'notional' | 'margin'

export const UNIT_NAMES: readonly (readonly [QtyUnit, Text])[] = [
  ['contract', msg({ message: '张', context: 'qty unit' })],
  ['base', msg({ message: '币', context: 'qty unit' })],
  ['notional', msg({ message: '名义价值', context: 'qty unit' })],
  ['margin', msg({ message: '保证金', context: 'qty unit' })],
]

const MARGIN_UNITS: readonly QtyUnit[] = ['contract', 'base', 'notional', 'margin']
const SPOT_UNITS: readonly QtyUnit[] = ['base', 'notional']

/** 这个品种能选的单位：永续 / 期货四个，现货两个。 */
export const unitsOf = (margin: boolean): readonly QtyUnit[] => (margin ? MARGIN_UNITS : SPOT_UNITS)

export const isQtyUnit = (value: unknown): value is QtyUnit => UNIT_NAMES.some(([id]) => id === value)

/** 面板设置里存的单位在这个品种上不能选（换了品种）就回到第一个。 */
export const unitFor = (saved: unknown, margin: boolean): QtyUnit => {
  const units = unitsOf(margin)
  return isQtyUnit(saved) && units.includes(saved) ? saved : units[0]
}

export type QtyBasis = {
  /** 一张合约折多少基础币；现货是 1。 */
  contractSize: string
  /** 换算用的价：限价单是限价，市价单是最新价；没有就换不了名义价值和保证金。 */
  price: string | null
  /** 杠杆倍数；现货没有。 */
  leverage: number | null
}

const sizeOf = (basis: QtyBasis): Dec | null => {
  const size = parseDec(basis.contractSize)
  return size && size.gt(0) ? size : null
}
const priceOf = (basis: QtyBasis): Dec | null => {
  const price = basis.price === null ? null : parseDec(basis.price)
  return price && price.gt(0) ? price : null
}

/** 单位 → 张。名义价值、保证金要价（保证金还要杠杆）；缺了是 null，不猜。 */
export function toContracts(value: Dec, unit: QtyUnit, basis: QtyBasis): Dec | null {
  const size = sizeOf(basis)
  if (!size) return null
  if (unit === 'contract') return value
  if (unit === 'base') return value.div(size)
  const price = priceOf(basis)
  if (!price) return null
  const notional = unit === 'notional' ? value : basis.leverage ? value.times(basis.leverage) : null
  return notional ? notional.div(price).div(size) : null
}

/** 张 → 单位（不取整，显示时再按位数截）。 */
export function fromContracts(contracts: Dec, unit: QtyUnit, basis: QtyBasis): Dec | null {
  const size = sizeOf(basis)
  if (!size) return null
  if (unit === 'contract') return contracts
  const coins = contracts.times(size)
  if (unit === 'base') return coins
  const price = priceOf(basis)
  if (!price) return null
  const notional = coins.times(price)
  return unit === 'notional' ? notional : basis.leverage ? notional.div(basis.leverage) : null
}

/** 向下取整到最小下单量的整数倍；步长是 0 或读不出来就不取整。 */
export function floorToStep(value: Dec, step: string): Dec {
  const size = parseDec(step)
  return size && size.gt(0) ? value.div(size).integerValue(D.ROUND_FLOOR).times(size) : value
}

/** 输入框里写的数换成会下的张数：张直接用（合不合法交给网关校验），别的单位向下取整到最小下单量；0 或换不了是 null。 */
export function orderContracts(typed: string, unit: QtyUnit, basis: QtyBasis, qtyStep: string): Dec | null {
  const value = parseDec(typed.trim())
  if (!value) return null
  const contracts = toContracts(value, unit, basis)
  if (!contracts) return null
  const placed = unit === 'contract' ? contracts : floorToStep(contracts, qtyStep)
  return placed.gt(0) ? placed : null
}

// 依据：金额两位 = 计价币（USDT/USD）最小单位 0.01 的通行显示精度；币最多 8 位 = BTC 最小单位聪（1e-8）。
// 只用于输入框回显，不进下单请求（请求里的数量由网关按品种步长校验）。
const MONEY_PLACES = 2
const COIN_PLACES = 8

/** 换成新单位后写进输入框的字：张按最小下单量的位数，币按（最小下单量 × 面值）的位数（没有步长最多 8 位），金额两位；去掉尾零。 */
export function unitText(
  value: Dec,
  unit: QtyUnit,
  basis: QtyBasis,
  qtyStep: string,
  round: 'nearest' | 'up' = 'nearest',
): string {
  const step = parseDec(qtyStep)
  const size = sizeOf(basis)
  const unitStep = step?.gt(0) && size ? (unit === 'base' ? step.times(size) : step) : null
  const coinPlaces = unitStep ? Math.min(unitStep.decimalPlaces() ?? 0, COIN_PLACES) : COIN_PLACES
  const places = unit === 'notional' || unit === 'margin' ? MONEY_PLACES : coinPlaces
  return value.decimalPlaces(places, round === 'up' ? D.ROUND_CEIL : D.ROUND_HALF_UP).toFixed()
}

/** 切单位：已填的数按当前价格和杠杆换成新单位的字；空着或换不了是空串。 */
export function switchUnit(typed: string, from: QtyUnit, to: QtyUnit, basis: QtyBasis, qtyStep: string): string {
  const value = parseDec(typed.trim())
  if (!value) return ''
  const contracts = toContracts(value, from, basis)
  const next = contracts ? fromContracts(contracts, to, basis) : null
  // 换成金额时向上取整：换回张时 orderContracts 向下取整，四舍五入会让 5 张来回换成 4 张（#1757 审查）。
  return next ? unitText(next, to, basis, qtyStep, to === 'notional' || to === 'margin' ? 'up' : 'nearest') : ''
}

/** 滑块的档位（用户 2026-10-18 定：0 / 25 / 50 / 75 / 100%）。 */
export const PCT_STOPS: readonly number[] = [0, 25, 50, 75, 100]

/**
 * 滑块 pct% 对应的张数：永续 = 可用保证金 × pct × 杠杆 ÷ 价 ÷ 面值；现货 = 可用余额 × pct ÷ 价 ÷ 面值（没有杠杆）。
 * 向下取整到最小下单量。缺价、缺可用额是 null。
 */
export function contractsForPct(pct: number, available: string | null, basis: QtyBasis, qtyStep: string): Dec | null {
  const avail = available === null ? null : parseDec(available)
  const price = priceOf(basis)
  const size = sizeOf(basis)
  if (!avail || !price || !size) return null
  const funds = avail
    .times(pct)
    .div(100)
    .times(basis.leverage ?? 1)
  return floorToStep(funds.div(price).div(size), qtyStep)
}

/** 现在这个数量占可用额的百分比（滑块的读数，可以落在档位之间）；缺价、缺可用额、没数量是 null。 */
export function pctOfAvailable(contracts: Dec | null, available: string | null, basis: QtyBasis): number | null {
  const avail = available === null ? null : parseDec(available)
  const price = priceOf(basis)
  const size = sizeOf(basis)
  if (!contracts || !avail || avail.lte(0) || !price || !size) return null
  const funds = contracts
    .times(size)
    .times(price)
    .div(basis.leverage ?? 1)
  return funds.div(avail).times(100).toNumber()
}
