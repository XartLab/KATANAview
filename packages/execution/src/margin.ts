// SPDX-License-Identifier: AGPL-3.0-only
import { at } from './at.ts'
import { canon, D, dec, ZERO, type Dec, type MarginMode, type Side } from '@katanaview/ledger'
import type { MaintenanceBracket } from './margin-rules.ts'

// U 本位（线性）永续合约的保证金计算（纯函数，决策记录 0026）：名义价值、所需初始保证金、维持保证金、可用保证金、预估强平价，
// 全仓与逐仓分开。金额、价格、数量一律是十进制字符串（ledger/num.ts 的十进制实例，18 位小数），不用浮点。
//
// 公式的出处（2026-10-18 读取）：币安帮助中心「How to Calculate Liquidation Price of USDⓈ-M Futures Contracts」
// https://www.binance.com/en/support/faq/detail/b3c689c1f50a44cabb3a84e663b81d93 。
// 下面的式子是从它的定义推出来的同一个等式，已经用原文的官方算例核对过（ETHUSDT 1,153.26、BTCUSDT 26,316.89，见 margin.test.ts）。
// API 文档「Notional and Leverage Brackets」（档位表）这次仍读不到，默认档位见 margin-rules.ts 的待核对。
//   定义：初始保证金 = 名义价值 ÷ 杠杆；维持保证金 = 名义价值 × 档位的维持保证金率 − 档位速算额；
//   保证金余额跌到维持保证金时强平；不含资金费；本机撮合的账户另把平仓的吃单手续费加进维持保证金（MarginInstrumentIn.closeFee）。
//   强平价 = 令「保证金余额 = 维持保证金」成立的价格 P，对一个线性合约的仓位（size 是有符号的标的数量 = 合约数 × 合约乘数，E 是开仓均价）：
//     多头 size > 0：  X + size·(P − E) = M + size·rate·P − cum   →  P = (size·E + M − cum − X) / (size·(1 − rate))
//     空头 size < 0，a = |size|：X − a·(P − E) = M + a·rate·P − cum  →  P = (X + a·E − M + cum) / (a·(1 + rate))
//   其中 X 是这个仓位能动用的资金：逐仓是它自己的保证金；全仓是「合约钱包 − 逐仓锁额 + 其他全仓仓位的浮动盈亏」；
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
  /** 其他全仓仓位的维持保证金（和平仓手续费）之和 M（逐仓为 0）。 */
  otherMaintenance: string
  /** 这份仓位的平仓手续费，跟维持保证金一起扣；不给就不算。 */
  closeFee?: CloseFee
}

/** 预估强平价（不含资金费）；算出来不是正数（价格走不到那里）是 null。 */
export function liquidationPriceOf(input: LiquidationInput): string | null {
  const size = dec(input.qty).times(dec(input.contractSize))
  if (size.isZero()) return null
  // 手续费也是名义价值乘一个率（加每张固定的钱），并进维持保证金率和速算额
  const rate = dec(input.rate).plus(dec(input.closeFee?.rate ?? '0'))
  const cum = dec(input.cum).minus(
    dec(input.qty)
      .abs()
      .times(dec(input.closeFee?.perUnit ?? '0')),
  )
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
  /** 现在的价：行情里有标记价用标记价，没有用最新价；还没有是 null，不猜。 */
  mark: string | null
  markSource?: MarkSource
  /**
   * 平仓手续费，跟维持保证金加在一起比（OKX 的维持保证金率分母是「维持保证金 + 爆仓手续费」，逐仓、全仓都是）：
   * https://www.okx.com/zh-hans/help/iii-single-currency-margin-cross-margin-trading
   * https://www.okx.com/en-us/help/vii-introduction-to-the-isolated-mode-of-single-multi-currency-portfolio-margin
   * 只有本机撮合的账户给。
   */
  closeFee?: CloseFee
}
/** 平掉一份仓位的吃单手续费：名义价值 × rate + 数量 × perUnit。 */
export type CloseFee = { rate: string; perUnit: string }
/** 现在的价是标记价还是最新价。 */
export type MarkSource = 'mark' | 'last'
/** lossPrice：算可用保证金时这份仓位按哪个价估盈亏（pick-price.ts 的 lossPrice）；不给就按 mark。 */
export type MarginPositionIn = { ref: string; qty: string; entry: string; lossPrice?: string | null }
/** 还在场上的委托（剩余量）；price 是 null 的（市价）按最新价算。 */
export type MarginOrderIn = {
  ref: string
  side: Side
  qty: string
  price: string | null
  /** 全成交的手续费：要看成交得起成交不起时才给，跟保证金一起冻结。 */
  fee?: string
}

/**
 * 现货持仓。权益按市值算它（浮盈亏进权益）；能不能当保证金照 OKX「合约模式」（以前叫单币种保证金）：同一个币结算的产品共用这个币的
 * 权益，别的币不算进来（https://www.okx.com/help/iii-single-currency-margin-cross-margin-trading ，2026-12-27 读）。
 * 所以买现货花掉的钱和现货买单占的钱都不再是保证金，现货涨了也不增加保证金；两个数分开写。
 */
export type SpotHoldingIn = {
  /** 花在现货上的钱（持仓成本）。 */
  cost: string
  /** 还挂着的现货买单占的钱。 */
  reserved: string
  /** 浮盈亏；缺价是 null。 */
  unrealized: string | null
}

export type AccountMarginIn = {
  /** 账户币种的钱包余额：入金 + 已平盈亏 − 手续费（ledger 的 summary.balance）。null 是没记过资金，不检查保证金。 */
  balance: string | null
  /** 同一个账户里的现货；没有就不给。 */
  spot?: SpotHoldingIn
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
  markSource: MarkSource | null
  /** 按现在的价算的名义价值。 */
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

/**
 * 强平价的说明，没有价时是原因：never 价格跌到 0 也不到线；reached 权益已经不够维持保证金（解得出价也标它）；
 * noPrice 有仓位缺现价；noFunds 账户没记过资金。
 */
export type LiquidationReason = 'never' | 'reached' | 'noPrice' | 'noFunds'

export type AccountMarginOut = {
  balance: string | null
  /** 钱包余额 + 全部仓位（含现货）的浮动盈亏。 */
  equity: string | null
  /** 当保证金用的钱：钱包余额 − 花在现货上的（SpotHoldingIn）。 */
  marginFunds: string | null
  /** 全仓仓位的初始保证金之和、逐仓仓位押的保证金之和、挂单冻结的（现货买单占的钱也在内）。 */
  crossMargin: string | null
  isolatedMargin: string | null
  reserved: string | null
  /** 可用保证金 = 当保证金用的钱 + 全仓浮动盈亏（标记价和最新价里取亏得多的，lossPrice）− 全仓初始保证金 − 逐仓保证金 − 挂单冻结；缺价或没记过资金是 null。 */
  available: string | null
  /** 合约可抵押权益 = 当保证金用的钱 + 合约浮动盈亏；现货的浮盈不在内，跟总权益（equity）是两回事。 */
  collateral: string | null
  /** 保证金占用率 =（全仓 + 逐仓 + 挂单冻结）÷ 合约可抵押权益；可抵押权益不是正数是 null。 */
  usage: string | null
  /**
   * 保证金余量 =（押着的 − 维持保证金）÷ 押着的：全仓一池、每份逐仓各一池，取最紧的那个。没有合约仓位是 1；到了强平线不大于 0。
   * 押着的已经不是正数时是 null（reached 必为真）。
   */
  buffer: string | null
  /** 有合约仓位已经到强平线。跟 buffer 出自同一次比较。 */
  reached: boolean
  positions: PositionMarginOut[]
  /** 算可用保证金缺最新价的品种。 */
  missingPrice: string[]
}

/**
 * 一个品种挂单要冻结的保证金（币安的做法是「买卖两边取大」，待核对）：
 * 把这一边的单全成交后持仓的绝对值比现在多出来的那部分，按挂单价算名义价值、除以杠杆；买卖两边取较大的一边。
 * 所以减仓的单冻结 0，括号单的止盈止损（和入场单反方向）不额外冻结，反手只冻结反向多出来的部分。
 * 反手只按净增量押保证金，手续费按整张收；缩仓释放的钱可以抵手续费。缺价（市价单又没有最新价）返回 null。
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
    if (added.lte(0) && (after.times(h).gte(0) || !mine.some((order) => order.fee !== undefined))) continue
    let cost = ZERO
    let fees = ZERO
    for (const order of mine) {
      const price = order.price ?? instrument.mark
      if (price === null) return null
      cost = cost.plus(dec(order.qty).times(dec(price)))
      fees = fees.plus(dec(order.fee ?? '0'))
    }
    const margin = cost.times(dec(instrument.contractSize)).div(instrument.leverage)
    worst = D.max(worst, margin.times(added).div(total).plus(fees))
  }
  return canon(worst)
}

/** 逐仓从合约钱包划出。锁额随台账里的剩余仓位和杠杆变化，不随行情变化。 */
export const crossCash = (wallet: Dec | string | null, locked: Dec | string): Dec | null =>
  wallet === null ? null : (typeof wallet === 'string' ? dec(wallet) : wallet).minus(locked)

/** 账户的保证金：每个仓位的名义价值、保证金、强平价，以及可用保证金。 */
export function accountMargin(input: AccountMarginIn): AccountMarginOut {
  const balance = input.balance === null ? null : dec(input.balance)
  const wallet = balance === null ? null : balance.minus(dec(input.spot?.cost ?? '0'))
  const spotPnl = input.spot ? (input.spot.unrealized === null ? null : dec(input.spot.unrealized)) : ZERO
  const missing = new Set<string>()
  type Row = PositionMarginOut & {
    cross: boolean
    im: Dec
    mm: Dec | null
    /** 维持保证金 + 平仓手续费：权益到这里就强平。 */
    need: Dec | null
    closeFee: CloseFee
    pnl: Dec | null
    /** 按亏得多的价估的盈亏：只给可用保证金。 */
    loss: Dec | null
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
    const closeFee = instrument.closeFee ?? { rate: '0', perUnit: '0' }
    const need =
      mm === null || notional === null
        ? null
        : mm.plus(notional.times(dec(closeFee.rate))).plus(dec(position.qty).abs().times(dec(closeFee.perUnit)))
    const pnl = mark === null ? null : size.times(mark.minus(entry))
    const worst = position.lossPrice ?? instrument.mark
    const loss = worst === null ? null : size.times(dec(worst).minus(entry))
    rows.push({
      ref: position.ref,
      mode: instrument.mode,
      leverage: instrument.leverage,
      qty: position.qty,
      entry: position.entry,
      mark: instrument.mark,
      markSource: instrument.mark === null ? null : (instrument.markSource ?? 'last'),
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
      need,
      closeFee,
      pnl,
      loss,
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

  const cash = crossCash(wallet, isolatedMargin)
  const crossFunds = cash === null || crossPnl === null ? null : cash.plus(crossPnl)
  const crossNeed = sum(crossRows.map((row) => row.need))
  /** 每份仓位那一池的余量；押着的不是正数是 null。 */
  const pools: (Dec | null)[] = []
  for (const row of rows) {
    const others = row.cross ? crossRows.filter((other) => other !== row) : []
    const otherPnl = sum(others.map((other) => other.pnl))
    const otherNeed = sum(others.map((other) => other.need))
    row.crossPeers = others.length
    if (row.bracket === null || otherPnl === null || otherNeed === null) {
      row.liquidationReason = 'noPrice'
      continue
    }
    if (row.cross && wallet === null) {
      row.liquidationReason = 'noFunds'
      continue
    }
    const funds = row.cross ? crossFunds! : row.im.plus(row.pnl!)
    const maintenance = row.cross ? crossNeed! : row.need!
    row.marginRatio = maintenance.gt(0) ? canon(funds.div(maintenance)) : null
    pools.push(funds.gt(0) ? funds.minus(maintenance).div(funds) : null)
    row.liquidationPrice = solveLiquidation(
      {
        qty: row.qty,
        entry: row.entry,
        contractSize: row.contractSize,
        funds: canon(row.cross ? cash!.plus(otherPnl) : row.im),
        otherMaintenance: canon(otherNeed),
        closeFee: row.closeFee,
      },
      row.brackets,
      row.bracket,
    )
    // 已经不够维持保证金：账户里每个全仓仓位都到线，不看解不解得出价（解不出时不能写成「不会触发」）
    if (funds.lte(maintenance)) row.liquidationReason = 'reached'
    else if (row.liquidationPrice === null) row.liquidationReason = 'never'
  }

  // 挂单冻结
  let reserved: Dec | null = dec(input.spot?.reserved ?? '0')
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

  const crossLoss = sum(crossRows.map((row) => row.loss))
  const available =
    cash === null || crossLoss === null || reserved === null
      ? null
      : cash.plus(crossLoss).minus(crossMargin).minus(reserved)
  const collateral = wallet === null || allPnl === null ? null : wallet.plus(allPnl)
  const used = reserved === null ? null : crossMargin.plus(isolatedMargin).plus(reserved)
  // 缺价、没记过资金的仓位没有池：合计不拿部分的冒充
  const buffer =
    pools.length < rows.length || wallet === null
      ? null
      : pools.reduce<Dec | null>((least, pool) => (least && pool ? (pool.lt(least) ? pool : least) : null), dec('1'))
  return {
    balance: balance === null ? null : canon(balance),
    equity: balance === null || allPnl === null || spotPnl === null ? null : canon(balance.plus(allPnl).plus(spotPnl)),
    marginFunds: wallet === null ? null : canon(wallet),
    crossMargin: canon(crossMargin),
    isolatedMargin: canon(isolatedMargin),
    reserved: reserved === null ? null : canon(reserved),
    available: available === null ? null : canon(available),
    collateral: collateral === null ? null : canon(collateral),
    usage: collateral === null || used === null || !collateral.gt(0) ? null : canon(used.div(collateral)),
    buffer: buffer === null ? null : canon(buffer),
    reached: rows.some((row) => row.liquidationReason === 'reached'),
    positions: rows.map(
      ({
        cross: _cross,
        im: _im,
        mm: _mm,
        need: _need,
        closeFee: _fee,
        pnl: _pnl,
        loss: _loss,
        bracket: _b,
        brackets: _bs,
        contractSize: _cs,
        ...out
      }) => out,
    ),
    missingPrice: [...missing],
  }
}
