// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { D, parseDec, type Dec } from '@katanaview/ledger'
import { contractSize, hasContractSize, type Instrument } from '@katanaview/market/instruments'
import type { Text } from '../../../i18n/text'

// 下单面板的数量单位与百分比滑块的纯函数（#1044，#387 第二刀；单位与档位照用户 2026-10-18 的决定）。
// 下单请求里的数量一直是「张」（台账记的单位，名义价值 = 价 × 数量 × 合约面值）；面板上可以换成别的单位输入，
// 提交前换回张并按最小下单量向下取整。换算全程用十进制（决策记录 0014），不经 JS 数字。
// 来源：deepentropy/opentrader 没有这几个单位的换算（它只有按风险反推的数量），这里自己写，没有搬代码。

/**
 * 张、币（或股）、名义价值（计价币）、保证金（计价币，名义价值 ÷ 杠杆）、风险金额（计价币：打到止损亏多少，照 TradingView「SL enables quantity in risk」）。
 * 现货没有张和保证金；风险金额只在面板设置开了「止损决定数量」时有。
 */
export type QtyUnit = 'contract' | 'base' | 'notional' | 'margin' | 'risk'

export const UNIT_NAMES: readonly (readonly [QtyUnit, Text])[] = [
  ['contract', msg({ message: '张', context: 'qty unit' })],
  ['base', msg({ message: '币', context: 'qty unit' })],
  ['notional', msg({ message: '名义价值', context: 'qty unit' })],
  ['margin', msg({ message: '保证金', context: 'qty unit' })],
  ['risk', msg({ message: '风险金额', context: 'qty unit' })],
]

const MARGIN_UNITS: readonly QtyUnit[] = ['contract', 'base', 'notional', 'margin']
const SPOT_UNITS: readonly QtyUnit[] = ['base', 'notional']

/** 这个品种能选的单位：永续 / 期货四个（不知道一张合约折多少币的，去掉「张」），现货两个；按风险下单时末尾多「风险金额」。 */
export const unitsOf = (margin: boolean, faceKnown = true, risk = false): readonly QtyUnit[] => {
  const units = margin ? (faceKnown ? MARGIN_UNITS : MARGIN_UNITS.filter((unit) => unit !== 'contract')) : SPOT_UNITS
  return risk ? [...units, 'risk'] : units
}

export const isQtyUnit = (value: unknown): value is QtyUnit => UNIT_NAMES.some(([id]) => id === value)

/** 面板设置里存的单位在这个品种上不能选（换了品种）就回到第一个。 */
export const unitFor = (saved: unknown, margin: boolean, faceKnown = true, risk = false): QtyUnit => {
  const units = unitsOf(margin, faceKnown, risk)
  return isQtyUnit(saved) && units.includes(saved) ? saved : units[0]
}

/**
 * 填的数量连单位存成一个值（`2 contract`）：数字只在填它时的单位上有意义。分成两项存，撤销一步、只切单位、
 * 只写进去一项，都会让旧数字换个单位活过来（2 张成 2 个币，#3460）。空着就是没填。
 */
export const writeQty = (text: string, unit: QtyUnit): string => (text.trim() === '' ? '' : `${text.trim()} ${unit}`)

/** 读出填的数量。单位跟现在的对不上（或没写单位）：当没填，`refill` 要人重新填，这时不能拿默认数量顶上。 */
export const readQty = (saved: unknown, unit: QtyUnit): { typed: string; refill: boolean } => {
  if (typeof saved !== 'string' || saved.trim() === '') return { typed: '', refill: false }
  const [, typed, was] = /^(.*) (\S+)$/.exec(saved) ?? []
  return was === unit ? { typed, refill: false } : { typed: '', refill: true }
}

/** 品种目录里一张合约折多少基础币（`contractSize`，决策记录 0044 的 2026-11-15 修订）；数据源没给就是 null，这时没有「张」可选。 */
export const faceValueOf = (instrument: Pick<Instrument, 'contractMultiplier' | 'unitOfMeasureQty'>): string | null =>
  hasContractSize(instrument) ? String(contractSize(instrument)) : null

export type QtyBasis = {
  /** 下单请求里的一个数量折多少基础币：回放账户是台账规格的合约面值，交易所账户的请求数量就是基础币，是 1。 */
  contractSize: string
  /**
   * 「张」这个单位的一张合约折多少基础币（OKX 的 ctVal，品种目录的合约乘数）；不知道是 null，这时没有「张」可选。
   * 和 contractSize 分开：交易所账户的请求数量是基础币，用户输入「1 张」要乘上它才是请求数量（#1757 审查：写死 1 会让 ctVal=0.01 的永续下单量放大 100 倍）。
   */
  faceValue: string | null
  /** 这个品种带保证金（永续 / 期货）：杠杆没读到（null）时按保证金算的量换不了，不按 1 倍猜。 */
  margin: boolean
  /** 换算用的价：限价单是限价，市价单是最新价；没有就换不了名义价值和保证金。 */
  price: string | null
  /** 杠杆倍数；现货没有。 */
  leverage: number | null
  /** 止损价（开着止损时）：按风险金额换算要它；没有是 null。 */
  stopLoss?: string | null
}

const sizeOf = (basis: QtyBasis): Dec | null => {
  const size = parseDec(basis.contractSize)
  return size && size.gt(0) ? size : null
}
/** 一张折多少个请求数量；不知道面值是 null。 */
const perContract = (basis: QtyBasis): Dec | null => {
  const size = sizeOf(basis)
  const face = basis.faceValue === null ? null : parseDec(basis.faceValue)
  return size && face && face.gt(0) ? face.div(size) : null
}
const leverageOf = (basis: QtyBasis): number | null => (basis.margin ? basis.leverage : 1)
const priceOf = (basis: QtyBasis): Dec | null => {
  const price = basis.price === null ? null : parseDec(basis.price)
  return price && price.gt(0) ? price : null
}
/** 入场到止损每个基础币亏多少；缺价、缺止损、两价相同是 null。 */
const stopDistance = (basis: QtyBasis): Dec | null => {
  const price = priceOf(basis)
  const stop = basis.stopLoss ? parseDec(basis.stopLoss.trim()) : null
  const distance = price && stop ? price.minus(stop).abs() : null
  return distance && distance.gt(0) ? distance : null
}

/** 单位 → 请求数量（下面和函数名里的「张」都指下单请求里的数量单位）。名义价值、保证金要价（保证金还要杠杆）；缺了是 null，不猜。 */
export function toContracts(value: Dec, unit: QtyUnit, basis: QtyBasis): Dec | null {
  const size = sizeOf(basis)
  if (!size) return null
  if (unit === 'contract') {
    const ratio = perContract(basis)
    return ratio ? value.times(ratio) : null
  }
  if (unit === 'base') return value.div(size)
  if (unit === 'risk') {
    const distance = stopDistance(basis)
    return distance ? value.div(distance).div(size) : null
  }
  const price = priceOf(basis)
  if (!price) return null
  const notional = unit === 'notional' ? value : basis.leverage ? value.times(basis.leverage) : null
  return notional ? notional.div(price).div(size) : null
}

/** 张 → 单位（不取整，显示时再按位数截）。 */
export function fromContracts(contracts: Dec, unit: QtyUnit, basis: QtyBasis): Dec | null {
  const size = sizeOf(basis)
  if (!size) return null
  if (unit === 'contract') {
    const ratio = perContract(basis)
    return ratio ? contracts.div(ratio) : null
  }
  const coins = contracts.times(size)
  if (unit === 'base') return coins
  if (unit === 'risk') {
    const distance = stopDistance(basis)
    return distance ? coins.times(distance) : null
  }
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
  const placed = unit === 'contract' && perContract(basis)?.eq(1) ? contracts : floorToStep(contracts, qtyStep)
  return placed.gt(0) ? placed : null
}

/** 以计价币金额计的单位：名义价值、保证金、风险金额。 */
export const isMoneyUnit = (unit: QtyUnit) => unit === 'notional' || unit === 'margin' || unit === 'risk'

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
  const ratio = perContract(basis)
  // 最小下单量写在请求数量上：币 = × 每个请求数量折多少币，张 = ÷ 每张折多少个请求数量（#1757 独立审 N1）
  const unitStep =
    step?.gt(0) && size
      ? unit === 'base'
        ? step.times(size)
        : unit === 'contract' && ratio
          ? step.div(ratio)
          : step
      : null
  const coinPlaces = unitStep ? Math.min(unitStep.decimalPlaces() ?? 0, COIN_PLACES) : COIN_PLACES
  const places = isMoneyUnit(unit) ? MONEY_PLACES : coinPlaces
  return value.decimalPlaces(places, round === 'up' ? D.ROUND_CEIL : D.ROUND_HALF_UP).toFixed()
}

/** 下单请求里的数量（字符串）按某个单位写成输入框里的字；空、读不出、换不了是空串。 */
export function requestText(request: string, unit: QtyUnit, basis: QtyBasis, qtyStep: string): string {
  const value = parseDec(request.trim())
  const shown = value ? fromContracts(value, unit, basis) : null
  return shown ? unitText(shown, unit, basis, qtyStep) : ''
}

/** 切单位：已填的数按当前价格和杠杆换成新单位的字；空着或换不了是空串。 */
export function switchUnit(typed: string, from: QtyUnit, to: QtyUnit, basis: QtyBasis, qtyStep: string): string {
  const value = parseDec(typed.trim())
  if (!value) return ''
  const contracts = toContracts(value, from, basis)
  const next = contracts ? fromContracts(contracts, to, basis) : null
  // 换成金额时向上取整：换回张时 orderContracts 向下取整，四舍五入会让 5 张来回换成 4 张（#1757 审查）。
  return next ? unitText(next, to, basis, qtyStep, isMoneyUnit(to) ? 'up' : 'nearest') : ''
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
  const leverage = leverageOf(basis)
  if (leverage === null) return null
  const funds = avail.times(pct).div(100).times(leverage)
  return floorToStep(funds.div(price).div(size), qtyStep)
}

/** 现在这个数量占可用额的百分比（滑块的读数，可以落在档位之间）；数量空着是 0%（滑块要能从 0 拖起），缺价、缺可用额、缺杠杆是 null。 */
export function pctOfAvailable(contracts: Dec | null, available: string | null, basis: QtyBasis): number | null {
  const avail = available === null ? null : parseDec(available)
  const price = priceOf(basis)
  const size = sizeOf(basis)
  const leverage = leverageOf(basis)
  if (!avail || avail.lte(0) || !price || !size || leverage === null) return null
  if (!contracts) return 0
  const funds = contracts.times(size).times(price).div(leverage)
  return funds.div(avail).times(100).toNumber()
}

/** 换单位时存着的数量跟着换算。本来就要重填的、换算不出来的（没价、没止损）、
 * 换过去下单数量会变的（金额进到分，小单会差几倍）留着旧值：单位对不上，接着要人重填。 */
export function switchQty(saved: unknown, from: QtyUnit, to: QtyUnit, basis: QtyBasis, qtyStep: string): string {
  const { typed } = readQty(saved, from)
  const moved = typed === '' ? '' : switchUnit(typed, from, to, basis, qtyStep)
  const before = orderContracts(typed, from, basis, qtyStep)
  const after = orderContracts(moved, to, basis, qtyStep)
  if (before && after?.eq(before)) return writeQty(moved, to)
  return typeof saved === 'string' ? saved : ''
}
