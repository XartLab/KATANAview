// SPDX-License-Identifier: AGPL-3.0-only
import { at } from './at.ts'
import { canon, dec, ZERO, type Dec, type MarginMode, type Side } from '@katanaview/ledger'
import type { MaintenanceBracket } from './margin-rules.ts'

// U 本位（线性）永续合约的保证金计算（纯函数，决策记录 0026）：名义价值、所需初始保证金、维持保证金、可用保证金、预估强平价，
// 全仓与逐仓分开。金额、价格、数量一律是十进制字符串（ledger/num.ts 的十进制实例，18 位小数），不用浮点。
//
// 公式的出处（2026-10-18 读取）：币安帮助中心「How to Calculate Liquidation Price of USDⓈ-M Futures Contracts」
// https://www.binance.com/en/support/faq/detail/b3c689c1f50a44cabb3a84e663b81d93 。
// 下面的式子是从它的定义推出来的同一个等式，已经用原文的官方算例核对过（ETHUSDT 1,153.26、BTCUSDT 26,316.89，见 margin.test.ts）。
// API 文档「Notional and Leverage Brackets」（档位表）这次仍读不到，默认档位见 margin-rules.ts 的待核对。
//   定义：初始保证金 = 名义价值 ÷ 杠杆；维持保证金 = 名义价值 × 档位的维持保证金率 − 档位速算额；
//   保证金余额跌到维持保证金时强平；不含手续费与资金费；逐仓只押这个仓位自己的保证金，全仓用整个账户的钱包余额。
//   强平价 = 令「保证金余额 = 维持保证金」成立的价格 P，对一个线性合约的仓位（size 是有符号的标的数量 = 合约数 × 合约乘数，E 是开仓均价）：
//     多头 size > 0：  X + size·(P − E) = M + size·rate·P − cum   →  P = (size·E + M − cum − X) / (size·(1 − rate))
//     空头 size < 0，a = |size|：X − a·(P − E) = M + a·rate·P − cum  →  P = (X + a·E − M + cum) / (a·(1 + rate))
//   其中 X 是这个仓位能动用的资金：逐仓是它自己的保证金；全仓是「钱包余额 − 逐仓仓位占的保证金 + 其他全仓仓位的浮动盈亏」；
//   M 是其他全仓仓位的维持保证金之和（逐仓为 0）。对照币安原文：X = WB + UPNL1，M = TMM1，cum = cumB；逐仓时 WB 是这个仓位的逐仓余额，
//   TMM1 = UPNL1 = 0。
// 查过的现成库：ccxt（Binance 适配器里的强平价字段来自接口返回，没有可单独调用的公式；它也是整库依赖，只为这几行不值得）、
//   bignumber.js（已在用，十进制）。没有找到只做保证金与强平价、可以直接依赖的小库，所以自己写；每条公式都在 margin.test.ts 里有手算的例子。
// 设计稿样稿的一个例子（#387 评论第三版）：钱包 20,000、全仓、合并后持有 2 个、均价 105,144.55、维持保证金率 0.4%
//   → P = (2·105,144.55 − 20,000) / (2·0.996) = 95,526.6566…，样稿写 95,526.7（取到 0.1）。测试里有这一条。
//
// 这一版没有的：开仓亏损（币安对挂单价比标记价差的单子多冻结的那部分）、资金费、手续费预留、多资产模式、分档的最大杠杆、
// 对冲持仓模式（回放账户是净头寸）。回放里没有标记价，用回放到的最新价顶（Gateway 传进来的就是它）。

const ONE = dec('1')

/** 数量 × 价格 × 合约乘数，取绝对值。 */
export const notionalOf = (qty: string, price: string, contractSize: string): string =>
  canon(dec(qty).abs().times(dec(price)).times(dec(contractSize)))

/** 所需初始保证金 = 名义价值 ÷ 杠杆。 */
export const initialMarginOf = (notional: string, leverage: number): string => canon(dec(notional).div(leverage))

/** 名义价值落在哪一档：第一个「不封顶，或名义价值不超过 upTo」的档位。 */
export function bracketFor(brackets: readonly MaintenanceBracket[], notional: string): MaintenanceBracket {
  const value = dec(notional)
  return (
    brackets.find((bracket) => bracket.upTo === null || value.lte(dec(bracket.upTo))) ??
    at(brackets, brackets.length - 1)
  )
}

/** 维持保证金 = 名义价值 × 维持保证金率 − 速算额，不小于 0。 */
export function maintenanceMarginOf(notional: string, bracket: Pick<MaintenanceBracket, 'rate' | 'cum'>): string {
  const margin = dec(notional).times(dec(bracket.rate)).minus(dec(bracket.cum))
  return canon(margin.lt(0) ? ZERO : margin)
}

export type LiquidationInput = {
  /** 有符号的合约数：多头正、空头负。 */
  qty: string
  entry: string
  contractSize: string
  rate: string
  cum: string
  /** 这个仓位能动用的资金 X（逐仓是它自己的保证金；全仓见文件头）。 */
  funds: string
  /** 其他全仓仓位的维持保证金之和 M（逐仓为 0）。 */
  otherMaintenance: string
}

/** 预估强平价（不含手续费与资金费）；算出来不是正数（价格走不到那里）是 null。 */
export function liquidationPriceOf(input: LiquidationInput): string | null {
  const size = dec(input.qty).times(dec(input.contractSize))
  if (size.isZero()) return null
  const rate = dec(input.rate)
  const cum = dec(input.cum)
  const funds = dec(input.funds)
  const other = dec(input.otherMaintenance)
  const entry = dec(input.entry)
  const price = size.gt(0)
    ? size
        .times(entry)
        .plus(other)
        .minus(cum)
        .minus(funds)
        .div(size.times(ONE.minus(rate)))
    : funds
        .plus(size.abs().times(entry))
        .minus(other)
        .plus(cum)
        .div(size.abs().times(ONE.plus(rate)))
  return price.gt(0) ? canon(price) : null
}

/**
 * 按档位表解强平价：强平时的名义价值不一定还在现在这一档，所以逐档解一次，取解出来的名义价值正好落在自己那一档的。
 * 档位在分界处连续（速算额就是干这个的），权益减维持保证金随价格单调，所以最多只有一档成立；档位表不连续、一档也不成立时按现在这一档算。
 */
export function solveLiquidation(
  input: Omit<LiquidationInput, 'rate' | 'cum'>,
  brackets: readonly MaintenanceBracket[],
  current: MaintenanceBracket,
): string | null {
  for (const bracket of brackets) {
    const price = liquidationPriceOf({ ...input, rate: bracket.rate, cum: bracket.cum })
    if (price !== null && bracketFor(brackets, notionalOf(input.qty, price, input.contractSize)) === bracket)
      return price
  }
  return liquidationPriceOf({ ...input, rate: current.rate, cum: current.cum })
}

// ---- 账户层 ----

export type MarginInstrumentIn = {
  ref: string
  contractSize: string
  mode: MarginMode
  leverage: number
  brackets: readonly MaintenanceBracket[]
  /** 最新价（回放到的）；还没有是 null，不猜。 */
  mark: string | null
}
export type MarginPositionIn = { ref: string; qty: string; entry: string }
/** 还在场上的委托（剩余量）；price 是 null 的（市价）按最新价算。 */
export type MarginOrderIn = { ref: string; side: Side; qty: string; price: string | null }

export type AccountMarginIn = {
  /** 账户币种的钱包余额：入金 + 已平盈亏 − 手续费（ledger 的 summary.balance）。null 是没记过资金，不检查保证金。 */
  balance: string | null
  instruments: ReadonlyMap<string, MarginInstrumentIn>
  positions: readonly MarginPositionIn[]
  orders: readonly MarginOrderIn[]
}

export type PositionMarginOut = {
  ref: string
  mode: MarginMode
  leverage: number
  qty: string
  entry: string
  mark: string | null
  /** 按最新价的名义价值。 */
  notional: string | null
  /** 初始保证金 = 开仓均价 × 数量 × 乘数 ÷ 杠杆（全仓、逐仓一样；设计稿样稿的「占用保证金」就是这么算的）。 */
  initialMargin: string | null
  maintenanceMargin: string | null
  unrealized: string | null
  /** 预估强平价；null 是价格走不到、或缺价 / 缺余额算不出，原因在 liquidationReason。 */
  liquidationPrice: string | null
  liquidationReason: LiquidationReason | null
  /** 维持保证金率 = 能动用的权益 ÷ 维持保证金（同 OKX mgnRatio：1 是 100%，跌到 1 就到强平线）。全仓按整个账户，逐仓按本份。 */
  marginRatio: string | null
  /** 同账户还有几个别的全仓仓位：大于 0 时强平价是「它们价格不变时」的价。逐仓是 0。 */
  crossPeers: number
}

/** 强平价为什么没有：never 价格跌到 0 也不到线；noPrice 有仓位缺最新价；noFunds 账户没记过资金。 */
export type LiquidationReason = 'never' | 'noPrice' | 'noFunds'

export type AccountMarginOut = {
  balance: string | null
  /** 钱包余额 + 全部仓位的浮动盈亏。 */
  equity: string | null
  /** 全仓仓位的初始保证金之和、逐仓仓位押的保证金之和、挂单冻结的保证金。 */
  crossMargin: string | null
  isolatedMargin: string | null
  reserved: string | null
  /** 可用保证金 = 钱包余额 + 全仓浮动盈亏 − 全仓初始保证金 − 逐仓保证金 − 挂单冻结；缺价或没记过资金是 null。 */
  available: string | null
  positions: PositionMarginOut[]
  /** 算可用保证金缺最新价的品种。 */
  missingPrice: string[]
}

/**
 * 一个品种挂单要冻结的保证金（币安的做法是「买卖两边取大」，待核对）：
 * 把这一边的单全成交后持仓的绝对值比现在多出来的那部分，按挂单价算名义价值、除以杠杆；买卖两边取较大的一边。
 * 所以减仓的单冻结 0，括号单的止盈止损（和入场单反方向）不额外冻结，反手只冻结反向多出来的部分。
 * 缺价（市价单又没有最新价）返回 null。
 */
export function orderReserveOf(
  instrument: MarginInstrumentIn,
  held: string,
  orders: readonly MarginOrderIn[],
): string | null {
  const h = dec(held)
  let worst = ZERO
  for (const side of ['buy', 'sell'] as const) {
    const mine = orders.filter((order) => order.side === side)
    const total = mine.reduce((sum, order) => sum.plus(dec(order.qty)), ZERO)
    if (total.isZero()) continue
    const after = side === 'buy' ? h.plus(total) : h.minus(total)
    const added = after.abs().minus(h.abs())
    if (added.lte(0)) continue
    let cost = ZERO
    for (const order of mine) {
      const price = order.price ?? instrument.mark
      if (price === null) return null
      cost = cost.plus(dec(order.qty).times(dec(price)))
    }
    const notional = cost.times(added).div(total).times(dec(instrument.contractSize))
    if (notional.gt(worst)) worst = notional
  }
  return canon(worst.div(instrument.leverage))
}

/** 账户的保证金：每个仓位的名义价值、保证金、强平价，以及可用保证金。 */
export function accountMargin(input: AccountMarginIn): AccountMarginOut {
  const balance = input.balance === null ? null : dec(input.balance)
  const missing = new Set<string>()
  type Row = PositionMarginOut & {
    cross: boolean
    im: Dec
    mm: Dec | null
    pnl: Dec | null
    bracket: MaintenanceBracket | null
    brackets: readonly MaintenanceBracket[]
    contractSize: string
  }
  const rows: Row[] = []
  for (const position of input.positions) {
    const instrument = input.instruments.get(position.ref)
    if (!instrument || dec(position.qty).isZero()) continue
    const cs = dec(instrument.contractSize)
    const size = dec(position.qty).times(cs)
    const entry = dec(position.entry)
    const mark = instrument.mark === null ? null : dec(instrument.mark)
    if (mark === null) missing.add(position.ref)
    const notional = mark === null ? null : size.abs().times(mark)
    const bracket = notional === null ? null : bracketFor(instrument.brackets, canon(notional))
    const cross = instrument.mode === 'cross'
    const im = size.abs().times(entry).div(instrument.leverage)
    const mm = notional === null || bracket === null ? null : dec(maintenanceMarginOf(canon(notional), bracket))
    const pnl = mark === null ? null : size.times(mark.minus(entry))
    rows.push({
      ref: position.ref,
      mode: instrument.mode,
      leverage: instrument.leverage,
      qty: position.qty,
      entry: position.entry,
      mark: instrument.mark,
      notional: notional === null ? null : canon(notional),
      initialMargin: canon(im),
      maintenanceMargin: mm === null ? null : canon(mm),
      unrealized: pnl === null ? null : canon(pnl),
      liquidationPrice: null,
      liquidationReason: null,
      marginRatio: null,
      crossPeers: 0,
      cross,
      im,
      mm,
      pnl,
      bracket,
      brackets: instrument.brackets,
      contractSize: instrument.contractSize,
    })
  }

  const sum = (list: (Dec | null)[]): Dec | null =>
    list.some((item) => item === null) ? null : list.reduce<Dec>((total, item) => total.plus(item!), ZERO)
  const crossRows = rows.filter((row) => row.cross)
  const isolatedRows = rows.filter((row) => !row.cross)
  const total = (list: Dec[]): Dec => list.reduce<Dec>((all, item) => all.plus(item), ZERO)
  const crossMargin = total(crossRows.map((row) => row.im))
  const isolatedMargin = total(isolatedRows.map((row) => row.im))
  const crossPnl = sum(crossRows.map((row) => row.pnl))
  const allPnl = sum(rows.map((row) => row.pnl))

  // 强平价：逐仓用自己的保证金；全仓用「钱包 − 逐仓保证金 + 其他全仓浮动盈亏」，扣掉其他全仓仓位的维持保证金
  const ratioOf = (funds: Dec | null, maintenance: Dec | null): string | null =>
    funds === null || maintenance === null || !maintenance.gt(0) ? null : canon(funds.div(maintenance))
  const crossRatio = ratioOf(
    balance === null || crossPnl === null ? null : balance.minus(isolatedMargin).plus(crossPnl),
    sum(crossRows.map((row) => row.mm)),
  )
  for (const row of rows) {
    const others = row.cross ? crossRows.filter((other) => other !== row) : []
    const otherPnl = sum(others.map((other) => other.pnl))
    const otherMm = sum(others.map((other) => other.mm))
    row.crossPeers = others.length
    row.marginRatio = row.cross ? crossRatio : ratioOf(row.pnl && row.im.plus(row.pnl), row.mm)
    if (row.bracket === null || otherPnl === null || otherMm === null) {
      row.liquidationReason = 'noPrice'
      continue
    }
    if (row.cross && balance === null) {
      row.liquidationReason = 'noFunds'
      continue
    }
    row.liquidationPrice = solveLiquidation(
      {
        qty: row.qty,
        entry: row.entry,
        contractSize: row.contractSize,
        funds: canon(row.cross ? balance!.minus(isolatedMargin).plus(otherPnl) : row.im),
        otherMaintenance: canon(otherMm),
      },
      row.brackets,
      row.bracket,
    )
    if (row.liquidationPrice === null) row.liquidationReason = 'never'
  }

  // 挂单冻结
  let reserved: Dec | null = ZERO
  const refs = new Set(input.orders.map((order) => order.ref))
  for (const ref of refs) {
    const instrument = input.instruments.get(ref)
    if (!instrument) continue
    const held = input.positions
      .filter((position) => position.ref === ref)
      .reduce((total, p) => total.plus(dec(p.qty)), ZERO)
    const one = orderReserveOf(
      instrument,
      canon(held),
      input.orders.filter((order) => order.ref === ref),
    )
    if (one === null) {
      missing.add(ref)
      reserved = null
      break
    }
    reserved = reserved.plus(dec(one))
  }

  const available =
    balance === null || crossPnl === null || reserved === null
      ? null
      : balance.plus(crossPnl).minus(crossMargin).minus(isolatedMargin).minus(reserved)
  return {
    balance: balance === null ? null : canon(balance),
    equity: balance === null || allPnl === null ? null : canon(balance.plus(allPnl)),
    crossMargin: canon(crossMargin),
    isolatedMargin: canon(isolatedMargin),
    reserved: reserved === null ? null : canon(reserved),
    available: available === null ? null : canon(available),
    positions: rows.map(
      ({ cross: _cross, im: _im, mm: _mm, pnl: _pnl, bracket: _b, brackets: _bs, contractSize: _cs, ...out }) => out,
    ),
    missingPrice: [...missing],
  }
}

/**
 * 减仓按台账的配对次序从最早的一批平起（先进先出；均价法的账户只有一批）：平掉 qty 的成本，和剩下那些的均价（平光是 null）。
 * 不这么算，逐仓减仓后的均价、强平价会跟台账里的仓位对不上。
 */
export function closeLots(
  lots: readonly { qty: string; price: string }[],
  qty: string,
): { cost: string; restEntry: string | null } {
  let left = dec(qty)
  let cost = ZERO
  let size = ZERO
  let kept = ZERO
  for (const lot of lots) {
    const taken = left.lt(dec(lot.qty)) ? left : dec(lot.qty)
    left = left.minus(taken)
    cost = cost.plus(taken.times(dec(lot.price)))
    const rest = dec(lot.qty).minus(taken)
    size = size.plus(rest)
    kept = kept.plus(rest.times(dec(lot.price)))
  }
  return { cost: canon(cost), restEntry: size.gt(0) ? canon(kept.div(size)) : null }
}

/** 以 price 成交 qty（有符号，买正卖负）之后，仓位的数量与开仓均价：同向加仓取加权均价，减仓均价不变，反向超过原仓位以成交价重新开。 */
export function afterFill(
  held: string,
  entry: string | null,
  qty: string,
  price: string,
): { qty: string; entry: string } {
  const before = dec(held)
  const delta = dec(qty)
  const next = before.plus(delta)
  if (before.isZero() || entry === null || before.gt(0) === delta.gt(0))
    return {
      qty: canon(next),
      entry:
        before.isZero() || entry === null
          ? price
          : canon(
              before
                .abs()
                .times(dec(entry))
                .plus(delta.abs().times(dec(price)))
                .div(next.abs()),
            ),
    }
  if (next.isZero()) return { qty: '0', entry: price }
  return { qty: canon(next), entry: next.gt(0) === before.gt(0) ? entry : price }
}
