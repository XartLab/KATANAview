// SPDX-License-Identifier: AGPL-3.0-only
import { splitPair } from '../at.ts'
import type { PositionRow } from '../derive.ts'
import { bracketEntryOf, exitLegOf, type AutoStop } from '../legs.ts'
import { qtyPlaces, tickPlaces } from '../format.ts'
import { canon, dec, ZERO, type Dec } from '../num.ts'
import { pnlCurrency, type Leg } from '../pairing.ts'
import { sellReservation } from '../sell-reservation.ts'
import type { Account, AccountSource, InstrumentSpec, Money, Order } from '../types.ts'
import { lastPriceOf, type OwnQuote, type Prices, valuePosition, type ValuationOf } from './money.ts'
import type { SellableBreakdown } from '../sellable.ts'

// 叶行（#338 起从 panels/positions 下沉到这一层，行为没改）：从台账的持仓、在途委托、行情算出叶行（一个账户的一个品种）。
// 仓位簿面板按五种视角把它聚合成分组行；风险引擎（src/risk）用同一份叶行算敞口与集中度，Gateway 也在这一层之上。
// 规格：KATANAview 设计系统 components/PositionBook/README.md、portfolio.md §2–§3、product.md §3（读自该仓库，2026-10-16）。
// 持仓是 Fact，在途是已接受的 Plan，两者永不相加（要 Projected 去 RebalanceDesk）；浮盈、市值用实时价算，所以是「估算」。
// 台账里没有策略、没有交收规则、没有汇率：这三处各留一个注入点（strategyOf、sellable、不跨币种求和），不猜（决策记录 0005）。

/** 模拟账户的标：模拟盘（PAPER）与回放账户（SIM）。手工、导入、实盘账户没有。不可皮肤化（portfolio.md §3）。 */
export type SimTag = 'PAPER' | 'SIM' | 'LIVE'
/** 账户牌（#1459）：模拟 PAPER、回放 SIM、实盘 LIVE；手工与导入的账户不带牌。 */
const SIM_TAGS: Partial<Record<AccountSource, SimTag>> = { sim: 'PAPER', paper: 'PAPER', replay: 'SIM', live: 'LIVE' }

/** 账户短码：按建立的先后 A、B、C…Z、AA、AB…（不用颜色，颜色留给联动组）。 */
export function accountCode(index: number): string {
  let code = ''
  let rest = index
  do {
    code = String.fromCharCode(65 + (rest % 26)) + code
    rest = Math.floor(rest / 26) - 1
  } while (rest >= 0)
  return code
}

// ---- 叶行：一个账户的一个品种（对冲账户两条腿各一行） ----

export type BookAccount = {
  id: string
  index: number
  code: string
  name: string
  sim: SimTag | null
  /** 交易所账户的账户通道断开：数据可能过期（#1459）。 */
  stale: boolean
  /** 最近一次对账与交易所不符的品种。 */
  mismatch: ReadonlySet<string>
}

export type BookLeaf = {
  id: string
  account: BookAccount
  instrument: string
  /** 记账的腿：净持仓账户是 net，对冲账户多头、空头各一行。 */
  leg: Leg
  /** OKX 的永续：全仓还是逐仓，各一行。 */
  mode?: 'cross' | 'isolated'
  /** 有仓位（数量不是 0）。只有在途委托、还没成交的品种也有一行，held 是 false。 */
  held: boolean
  /** 有符号数量：多头正、空头负。 */
  qty: string
  /** T+1 下能卖的量（还没扣挂单）；没有交收规则时等于数量。挂卖另在在途里，再平衡台按「可卖 + 在途卖单」算能卖多少。 */
  avail: string
  /** 今天买入、T+1 锁住的量；没有交收规则是 '0'。 */
  t1Locked: string
  /** 挂着的卖单占用的可卖量；没有交收规则是 '0'。 */
  reserved: string
  /** 在途：已被接受、还没成交的委托的净数量（买正卖负），不含出场单。 */
  inflight: string
  flightOrders: number
  avgPrice: string | null
  last: string | null
  /** 价格写几位小数；不知道是 null。 */
  pricePlaces: number | null
  /** 数量写几位小数（台账里品种的数量步长）；不知道是 null。 */
  qtyPlaces: number | null
  /** 盈亏、市值的币种。 */
  currency: string
  openPnl: string | null
  /** 浮动盈亏、市值按哪个价算：有快照的账户是标记价，别的跟 last 一样。 */
  mark: string | null
  /** 那个价停在哪一刻；还在走是 null。 */
  stoppedAt: number | null
  /** 市值（有符号，数量 × 价 × 合约乘数；币本位合约是基础币）；没有行情是 null。 */
  mv: string | null
  /** 期货、永续、反向合约的市值是名义值。 */
  notional: boolean
  /** 占同币种合计（绝对值）的比例；没有市值是 null。 */
  weight: number | null
  closedPnl: Money[]
  fees: Money[]
  /** 持仓上还在场上的止盈价、止损价（出场单的价）；没设、没有持仓、账户读不到保护单（手工、导入）是 null。 */
  takeProfit: string | null
  stopLoss: string | null
  strategy: string | null
  assetClass: string | null
}

const LIVE_STATES = ['working', 'partial']

/** 在途：按（账户，品种）把还在场上的委托的未成交量加成净数量。 */
export function inflightByPair(orders: readonly Order[]): Map<string, { net: Dec; count: number }> {
  const out = new Map<string, { net: Dec; count: number }>()
  for (const order of orders) {
    if (!LIVE_STATES.includes(order.state)) continue
    // 止盈、止损（保护单、括号单的出场腿）是二选一的条件单，共用同一份量：加进来会重复，也不是想改变敞口的意图。
    if (exitLegOf(order)) continue
    const left = dec(order.qty).minus(dec(order.filledQty))
    if (left.lte(0)) continue
    const key = pairKey(order.accountId, order.instrument)
    const entry = out.get(key) ?? { net: ZERO, count: 0 }
    out.set(key, { net: entry.net.plus(order.side === 'buy' ? left : left.negated()), count: entry.count + 1 })
  }
  return out
}
const pairKey = (accountId: string, instrument: string) => `${accountId}\u0000${instrument}`

/**
 * 持仓上的止盈价、止损价：这个账户这个品种、方向与持仓相反（多头卖、空头买）、还在场上的出场单（保护单、括号单的出场腿）。
 * 止盈是限价单取价，止损是止损单取触发价；同一边有保护单和括号单时取保护单（用户后设的）。读不到出场单是 null，不猜。
 */
export function exitPricesOf(orders: readonly Order[], accountId: string, instrument: string, qty: string) {
  const side = dec(qty).gt(0) ? 'sell' : 'buy'
  const found: { takeProfit: string | null; stopLoss: string | null; autoStop?: AutoStop | undefined } = {
    takeProfit: null,
    stopLoss: null,
  }
  const rank = { takeProfit: -1, stopLoss: -1 }
  for (const order of orders) {
    if (order.accountId !== accountId || order.instrument !== instrument || order.side !== side) continue
    if (!LIVE_STATES.includes(order.state)) continue
    const exit = exitLegOf(order)
    if (!exit) continue
    // 未成交挂单的预设止盈止损只归入场单，不能拿来填当前仓位的保护框。
    const parent = bracketEntryOf(order)
    if (
      parent &&
      orders.some(
        (row) =>
          row.id === parent &&
          row.accountId === accountId &&
          LIVE_STATES.includes(row.state) &&
          dec(row.filledQty).isZero(),
      )
    )
      continue
    const price = exit.leg === 'takeProfit' ? (order.price ?? order.stopPrice) : (order.stopPrice ?? order.price)
    const score = exit.protection ? 1 : 0
    if (price === null || score <= rank[exit.leg]) continue
    rank[exit.leg] = score
    found[exit.leg] = price
    if (exit.leg === 'stopLoss') found.autoStop = exit.auto
  }
  return found
}

export type BookInput = {
  positions: readonly PositionRow[]
  /** 还在场上的委托（挂单、部分成交）。 */
  liveOrders: readonly Order[]
  /** 挂卖占用还需读取已结束的父单与出场腿。 */
  reservationOrders?: readonly Order[]
  accounts: readonly Account[]
  specs: ReadonlyMap<string, InstrumentSpec>
  prices: Prices
  /** 账户自己的行情（回放账户只能用回放到的价，不用 prices 里的实时价，#336）；没给就都用 prices。 */
  ownQuote?: OwnQuote
  /** 服务算好的价与浮动盈亏；给了就照写，不按最新价算（现价那一列仍是最新价）。 */
  valuation?: ValuationOf
  /** 品种目录里的资产类别 id；查不到是 null（归「其他」）。 */
  classOf: (instrument: string) => string | null
  /** 哪条策略开的仓；台账现在不记，没给就都归「未归属」。 */
  strategyOf?: (accountId: string, instrument: string) => string | null
  /**
   * 可卖分解（sellable.ts 的 sellableBreakdown，下单校验读同一个函数）；品种没有交收规则返回 null，可卖就等于持仓
   * （决策记录 0019：规则跟着品种走，这里不认市场）。
   */
  sellable?: (position: {
    accountId: string
    instrument: string
    qty: string
  }) => Pick<SellableBreakdown, 'available' | 't1Locked' | 'reserved'> | null
  /** 品种目录里的价格精度；查不到是 null，改取台账里最小价位的小数位。 */
  pricePlaces?: (instrument: string) => number | null
}

const sellableFields = (
  breakdown: Pick<SellableBreakdown, 'available' | 't1Locked' | 'reserved'> | null,
  position: PositionRow,
  orders: readonly Order[],
): Pick<BookLeaf, 'avail' | 't1Locked' | 'reserved'> =>
  breakdown
    ? { avail: breakdown.available, t1Locked: breakdown.t1Locked, reserved: breakdown.reserved }
    : {
        avail: position.qty,
        t1Locked: '0',
        reserved: canon(sellReservation(orders, position.accountId, position.instrument).qty),
      }

/** 市值（有符号）：数量 × 价 × 合约乘数；反向合约是基础币；价为 0 的反向合约算不出。再平衡台（#337）用它算 Projected 的市值。 */
export function marketValue(qty: Dec, last: string, spec: InstrumentSpec): string | null {
  const size = qty.times(dec(spec.contractSize))
  const price = dec(last)
  if (spec.kind === 'inverse') return price.isZero() ? null : canon(size.div(price))
  return canon(size.times(price))
}
export const isNotional = (spec: InstrumentSpec | undefined): boolean =>
  spec !== undefined && (spec.kind === 'linear' || spec.kind === 'inverse' || spec.kind === 'future')

/** 台账里的持仓与在途委托，变成叶行（权重已按币种算好）。 */
export function bookLeaves(input: BookInput): BookLeaf[] {
  const accounts = new Map<string, BookAccount>(
    input.accounts.map((account, index) => [
      account.id,
      {
        id: account.id,
        index,
        code: accountCode(index),
        name: account.name,
        sim: SIM_TAGS[account.source] ?? null,
        stale: account.venue?.link === 'disconnected',
        mismatch: new Set((account.venue?.mismatch ?? []).map((item) => item.instrument)),
      },
    ]),
  )
  const flight = inflightByPair(input.liveOrders)
  const flightTaken = new Set<string>()
  const leaves: BookLeaf[] = []

  const base = (accountId: string, instrument: string, id: string, leg: Leg) => {
    const account = accounts.get(accountId)
    if (!account) return null
    const spec = input.specs.get(instrument)
    const key = pairKey(accountId, instrument)
    // 在途按（账户，品种）算，对冲账户有两条腿时只挂在第一条上
    const pending = flightTaken.has(key) ? undefined : flight.get(key)
    flightTaken.add(key)
    return {
      spec,
      common: {
        id,
        account,
        instrument,
        leg,
        last: lastPriceOf(input.prices, input.ownQuote, accountId, instrument),
        pricePlaces: input.pricePlaces?.(instrument) ?? tickPlaces(spec),
        qtyPlaces: qtyPlaces(spec),
        inflight: canon(pending?.net ?? ZERO),
        flightOrders: pending?.count ?? 0,
        currency: spec ? pnlCurrency(spec) : '',
        notional: isNotional(spec),
        strategy: input.strategyOf?.(accountId, instrument) ?? null,
        assetClass: input.classOf(instrument),
      },
    }
  }

  for (const position of input.positions) {
    if (position.lots.length === 0 || dec(position.qty).isZero()) continue
    const head = base(
      position.accountId,
      position.instrument,
      `${position.accountId}\u0000${position.instrument}\u0000${position.leg}${position.mode ? `\u0000${position.mode}` : ''}`,
      position.leg,
    )
    if (!head) continue
    const { spec, common } = head
    const known = input.valuation?.(position.accountId, position.instrument)
    const { mark, unrealized: pnl } = valuePosition(position, spec, known, common.last)
    const { takeProfit, stopLoss } = exitPricesOf(
      input.liveOrders,
      position.accountId,
      position.instrument,
      position.qty,
    )
    leaves.push({
      ...common,
      ...(position.mode ? { mode: position.mode } : {}),
      held: true,
      qty: position.qty,
      ...sellableFields(
        input.sellable?.(position) ?? null,
        position,
        spec?.allowShort ? [] : (input.reservationOrders ?? input.liveOrders),
      ),
      avgPrice: position.avgPrice,
      openPnl: pnl?.amount ?? null,
      mark,
      stoppedAt: known?.priceStoppedAt ?? null,
      mv: spec && mark !== null ? marketValue(dec(position.qty), mark, spec) : null,
      weight: null,
      closedPnl: position.realizedPnl,
      fees: position.fees,
      takeProfit,
      stopLoss,
    })
  }
  // 只有在途委托、还没有仓位的品种也要看得见：那是已接受的 Plan
  for (const [key] of flight) {
    if (flightTaken.has(key)) continue
    const [accountId, instrument] = splitPair(key)
    const head = base(accountId, instrument, `${key}\u0000flight`, 'net')
    if (!head) continue
    leaves.push({
      ...head.common,
      held: false,
      qty: '0',
      avail: '0',
      t1Locked: '0',
      reserved: '0',
      avgPrice: null,
      openPnl: null,
      mark: null,
      stoppedAt: null,
      mv: null,
      weight: null,
      closedPnl: [],
      fees: [],
      takeProfit: null,
      stopLoss: null,
    })
  }

  // 权重：占同币种合计（绝对值）的比例。没有汇率，不跨币种求和（决策记录 0005）。
  const totals = new Map<string, Dec>()
  for (const leaf of leaves)
    if (leaf.mv !== null) totals.set(leaf.currency, (totals.get(leaf.currency) ?? ZERO).plus(dec(leaf.mv).abs()))
  return leaves.map((leaf) => {
    const total = totals.get(leaf.currency)
    return leaf.mv !== null && total && !total.isZero()
      ? { ...leaf, weight: dec(leaf.mv).abs().div(total).toNumber() }
      : leaf
  })
}
