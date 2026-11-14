// SPDX-License-Identifier: AGPL-3.0-only
import {
  canon,
  dec,
  orderProvenance,
  slippageOf,
  ZERO,
  type Cashflow,
  type Intent,
  type InstrumentSpec,
  type Ledger,
  type Order,
  type ReconcileDiff,
  type ReconcileRun,
  type StrategyVersion,
  type Trade,
} from '@katanaview/ledger'

// 对账与盈亏结构面板的数（#1952，产品稿「对账与盈亏结构」）：从台账读出一个账户在一段时间窗里的成交、平仓配对、资金流水、最近一条对账记录，
// 算成「按下单价 → 滑点 → 手续费 → 资金费 → 到手」那一串，再加浮动盈亏和对账状态。纯函数，面板只管画。
// 口径（我们自定的，产品稿没写到的地方取最保守的）：
// - 到手 = 窗口内平掉的配对的毛盈亏 − 窗口内全部成交的手续费 + 窗口内资金费；只算账户币种，别的币种的笔数单独报。
// - 滑点 = 窗口内有下单时刻价格的成交的滑点合计（正是成本）；没有的单独计数，不估。反向合约的滑点是基础币，这里当作算不了。
// - 按下单价 = 到手 + 滑点 + 手续费 − 资金费：倒推出来的「如果每笔都按下单那一刻的价成交」。窗口里只要有一笔没有下单价（外部下单），这根就不画、也不倒推（产品稿：外部下单没有下单价），柱子改成各自从 0 起的单项。
// - 资金费、账单层（bills）和余额层（balance）的对账要本机服务给数据，没实装：台账里窗口内没有资金费流水就写未实装，不写 0。
// - 「没对上」是成交层对账记录里的差异折成账户币种的金额：手续费差、价差 × 数量；数量差和交易所多出或少了一整笔不折金额（只计笔数）。

export type WindowId = 'day' | 'week' | 'month'
export const WINDOWS: readonly WindowId[] = ['day', 'week', 'month']

/** 今日 / 本周（周一起）/ 本月，UTC 日历；到现在为止。 */
export function windowRange(id: WindowId, now: number): { from: number; to: number } {
  const date = new Date(now)
  const day = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  if (id === 'day') return { from: day, to: now }
  if (id === 'week') return { from: day - ((date.getUTCDay() + 6) % 7) * 86_400_000, to: now }
  return { from: Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1), to: now }
}

export type StructureBar =
  | { id: 'arrival' | 'take-home'; kind: 'total'; value: string }
  | { id: 'slippage' | 'fees' | 'funding'; kind: 'step'; value: string }
  | { id: 'arrival' | 'slippage' | 'funding'; kind: 'unavailable'; reason: 'no-arrival' | 'not-implemented' }
  | { id: 'floating'; kind: 'floating'; value: string | null }

export type ReconcileState =
  /** 全对上。 */
  | { kind: 'ok' }
  /** 有差异：amount 是折成账户币种的金额（算不出是 null），count 是没对上的笔数。 */
  | { kind: 'diff'; amount: string | null; count: number }
  /** 没法说对没对上（交易所数据没覆盖窗口、有换算不了单位的成交）。 */
  | { kind: 'incomplete' }
  /** 还没对过账。 */
  | { kind: 'none' }

export type ReconcileView = {
  currency: string
  state: ReconcileState
  run: ReconcileRun | null
  bars: StructureBar[]
  /** 窗口里没有下单时刻价格的成交笔数（滑点没算它们）。 */
  noArrival: number
  /** 窗口里不是账户币种的盈亏、手续费笔数（没算进来）。 */
  otherCurrency: number
  /** 毛盈亏算不出来（缺开仓数据）的配对数。 */
  noOpen: number
  /** 窗口里的成交笔数。 */
  trades: number
}

const inWindow = (time: number, range: { from: number; to: number }) => time >= range.from && time < range.to

/** 一条差异折成账户币种的金额；算不出来是 null。 */
export function diffAmount(diff: ReconcileDiff, qtyOf: (id: string) => string | null, currency: string): string | null {
  if (diff.ours === null || diff.theirs === null || diff.kind === 'missing' || diff.kind === 'extra') return null
  const gap = dec(diff.ours).minus(dec(diff.theirs)).abs()
  if (diff.kind === 'fee') return diff.field === `fee.${currency}` ? canon(gap) : null
  if (diff.kind === 'price') {
    const qty = diff.ourId ? qtyOf(diff.ourId) : null
    return qty === null ? null : canon(gap.times(dec(qty)))
  }
  return null
}

/** 没对上的笔数：同一笔的几处差异算一笔。 */
export const diffTrades = (diffs: readonly ReconcileDiff[]): number =>
  new Set(diffs.map((diff) => diff.ourId ?? `their:${diff.theirId}`)).size

function stateOf(run: ReconcileRun | null, qtyOf: (id: string) => string | null, currency: string): ReconcileState {
  if (!run) return { kind: 'none' }
  if (run.status === 'ok') return { kind: 'ok' }
  if (run.status === 'incomplete') return { kind: 'incomplete' }
  let total = ZERO
  let known = false
  for (const diff of run.diffs) {
    const amount = diffAmount(diff, qtyOf, currency)
    if (amount !== null) {
      total = total.plus(dec(amount))
      known = true
    }
  }
  return { kind: 'diff', amount: known ? canon(total) : null, count: diffTrades(run.diffs) }
}

/** 读台账、算一个账户在窗口里的盈亏结构与对账状态。floating 是浮动盈亏（要现价，调用方算好给；没有是 null）。 */
export function buildReconcileView(
  ledger: Ledger,
  accountId: string,
  range: { from: number; to: number },
  floating: string | null,
): ReconcileView {
  const account = ledger.queryAll({ kind: 'accounts', account: accountId })[0] as { currency: string } | undefined
  const currency = account?.currency ?? ''
  const trades = (ledger.queryAll({ kind: 'trades', account: accountId }) as Trade[]).filter(
    (trade) => trade.kind === 'fill' && inWindow(trade.time, range),
  )
  const specs = new Map((ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).map((spec) => [spec.ref, spec]))
  const orders = new Map((ledger.queryAll({ kind: 'orders', account: accountId }) as Order[]).map((o) => [o.id, o]))
  const intents = new Map((ledger.queryAll({ kind: 'intents', account: accountId }) as Intent[]).map((i) => [i.id, i]))
  const versions = new Map(
    (ledger.queryAll({ kind: 'strategyVersions', account: accountId }) as StrategyVersion[]).map((v) => [v.id, v]),
  )

  let otherCurrency = 0
  let fees = ZERO
  for (const trade of trades)
    for (const fee of trade.fees) {
      if (fee.currency === currency) fees = fees.plus(dec(fee.amount))
      else otherCurrency += 1
    }

  let gross = ZERO
  let noOpen = 0
  for (const match of ledger.derive().matches(accountId))
    if (inWindow(match.closeTime, range)) {
      if (match.pnl === null) noOpen += 1
      else if (match.pnlCurrency === currency) gross = gross.plus(dec(match.pnl))
      else otherCurrency += 1
    }

  const funding = (ledger.queryAll({ kind: 'cashflows', account: accountId }) as Cashflow[]).filter(
    (flow) => flow.kind === 'funding' && inWindow(flow.time, range),
  )
  const fundingSum = funding
    .filter((flow) => flow.currency === currency)
    .reduce((sum, f) => sum.plus(dec(f.amount)), ZERO)

  let slippage = ZERO
  let noArrival = 0
  let measured = 0
  for (const trade of trades) {
    const order = trade.orderId ? orders.get(trade.orderId) : undefined
    const arrival = order
      ? orderProvenance(
          order,
          (id) => intents.get(id),
          (id) => versions.get(id),
        ).arrival
      : 'unknown'
    const spec = specs.get(trade.instrument)
    const result =
      arrival !== 'unknown' && arrival.bid !== null && arrival.ask !== null && spec && spec.kind !== 'inverse'
        ? slippageOf(
            { side: trade.side, price: trade.price, qty: trade.qty },
            { orderType: 'market', arrival: { bid: arrival.bid, ask: arrival.ask } },
            spec,
          )
        : null
    if (result?.computable) {
      slippage = slippage.plus(dec(result.amount))
      measured += 1
    } else noArrival += 1
  }

  const takeHome = gross.minus(fees).plus(fundingSum)
  const hasFunding = funding.length > 0
  const arrivalValue = takeHome.plus(slippage).plus(fees).minus(fundingSum)

  const run =
    (ledger.queryAll({ kind: 'reconcileRuns', account: accountId }) as ReconcileRun[])
      .filter((entry) => entry.layer === 'trades')
      .sort((a, b) => b.at - a.at)[0] ?? null
  const tradeQty = new Map(
    (ledger.queryAll({ kind: 'trades', account: accountId }) as Trade[]).map((t) => [t.id, t.qty]),
  )

  const bars: StructureBar[] = [
    noArrival > 0
      ? { id: 'arrival', kind: 'unavailable', reason: 'no-arrival' }
      : { id: 'arrival', kind: 'total', value: canon(arrivalValue) },
    measured === 0 && trades.length > 0
      ? { id: 'slippage', kind: 'unavailable', reason: 'no-arrival' }
      : { id: 'slippage', kind: 'step', value: canon(slippage.negated()) },
    { id: 'fees', kind: 'step', value: canon(fees.negated()) },
    hasFunding
      ? { id: 'funding', kind: 'step', value: canon(fundingSum) }
      : { id: 'funding', kind: 'unavailable', reason: 'not-implemented' },
    { id: 'take-home', kind: 'total', value: canon(takeHome) },
    { id: 'floating', kind: 'floating', value: floating },
  ]
  return {
    currency,
    state: stateOf(run, (id) => tradeQty.get(id) ?? null, currency),
    run,
    bars,
    noArrival,
    otherCurrency,
    noOpen,
    trades: trades.length,
  }
}
