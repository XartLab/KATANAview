// SPDX-License-Identifier: AGPL-3.0-only
import { splitPair } from './at.ts'
import { groupKey, isEffective, type LedgerData } from './data.ts'
import { canon, dec, ZERO } from './num.ts'
import {
  pairFills,
  unrealizedPnl,
  type FillIn,
  type Leg,
  type Lot,
  type Match,
  type PairResult,
  type SpecIn,
} from './pairing.ts'
import { buildTrips, type Trip, type TripFill } from './trips.ts'
import type { Account, InstrumentSpec, Money, Trade } from './types.ts'

// 派生：持仓、开平仓配对、账户汇总。按（账户，品种）缓存配对结果，缓存键是分组的版本戳加账户的记账方法 / 持仓模式：
// 补录、导入一批成交只重算受影响的那几个分组（决策记录 0014）。

export type LegResult = { leg: Leg; result: PairResult }
export type GroupResult = { accountId: string; instrument: string; legs: LegResult[] }

export type PositionRow = {
  accountId: string
  instrument: string
  leg: Leg
  /** OKX 的永续：全仓还是逐仓（rowsByBook 才有）。 */
  mode?: 'cross' | 'isolated'
  qty: string
  avgPrice: string | null
  lots: Lot[]
  realizedPnl: Money[]
  fees: Money[]
}
export type MatchRow = Match & { accountId: string; instrument: string; leg: Leg }

export type AccountSummary = {
  accountId: string
  currency: string
  /** 入出金 + 已平盈亏 − 手续费 + 资金费等，只算账户币种；别的币种的盈亏和手续费在下面各自列。 */
  balance: string
  closedPnl: Money[]
  fees: Money[]
  cashflows: Money[]
}

const asFill = (trade: Trade): FillIn => ({
  id: trade.id,
  kind: trade.kind,
  side: trade.side,
  qty: trade.qty,
  price: trade.price,
  time: trade.time,
  seq: trade.seq,
  fees: trade.fees,
})

export function createDerivation(data: LedgerData) {
  const asTripFill = (trade: Trade): TripFill => ({
    ...asFill(trade),
    execId: trade.execId,
    liquidated: !!trade.orderId && !!data.orders.get(trade.orderId)?.liquidation,
  })
  const cache = new Map<string, { key: string; value: GroupResult }>()
  const tripCache = new Map<string, { key: string; value: Trip[] }>()
  const stats = { computed: 0 }

  /** 模拟和回放允许精确平掉逐笔余量。交易所现货仍按步长隐藏无法交易的尾差。 */
  const floorOf = (spec: InstrumentSpec, account?: Account): string =>
    spec.minQty !== undefined && (account?.source === 'paper' || account?.source === 'replay')
      ? '0'
      : dec(spec.qtyStep).gt(0)
        ? spec.qtyStep
        : (spec.dustBelow ?? spec.minQty ?? '0')

  const specOf = (instrument: string, account?: Account): SpecIn | null => {
    const spec = data.instruments.get(instrument)
    return spec
      ? {
          kind: spec.kind,
          base: spec.base,
          quote: spec.quote,
          tickSize: spec.tickSize,
          contractSize: spec.contractSize,
          allowShort: spec.allowShort,
          dustBelow: floorOf(spec, account),
        }
      : null
  }

  const effectiveTrades = (ids: ReadonlySet<string>): Trade[] =>
    [...ids].flatMap((id) => {
      const trade = data.trades.get(id)
      return trade && isEffective(data, trade) ? [trade] : []
    })

  function group(account: Account, instrument: string): GroupResult | null {
    const key = groupKey(account.id, instrument)
    const spec = specOf(instrument, account)
    const ids = data.groups.get(key)
    if (!spec || !ids) return null
    const stamp = `${data.stamps.get(key) ?? 0}|${account.costMethod}|${account.positionMode}`
    const cached = cache.get(key)
    if (cached && cached.key === stamp) return cached.value
    const trades = effectiveTrades(ids)
    stats.computed += 1
    const legs: LegResult[] =
      account.positionMode === 'hedge'
        ? (['long', 'short'] as const).map((leg) => ({
            leg,
            result: pairFills(trades.filter((t) => t.positionSide === leg).map(asFill), spec, account.costMethod, leg),
          }))
        : [{ leg: 'net', result: pairFills(trades.map(asFill), spec, account.costMethod, 'net') }]
    const value: GroupResult = { accountId: account.id, instrument, legs }
    cache.set(key, { key: stamp, value })
    return value
  }

  /** 一个账户 × 品种分出的「一笔交易」（trips.ts），缓存键同配对。 */
  function groupTrips(account: Account, instrument: string): Trip[] {
    const key = groupKey(account.id, instrument)
    const spec = specOf(instrument, account)
    const ids = data.groups.get(key)
    if (!spec || !ids) return []
    const stamp = `${data.stamps.get(key) ?? 0}|${account.costMethod}|${account.positionMode}`
    const cached = tripCache.get(key)
    if (cached && cached.key === stamp) return cached.value
    const trades = effectiveTrades(ids)
    const scope = { accountId: account.id, instrument }
    const value =
      account.positionMode === 'hedge'
        ? (['long', 'short'] as const).flatMap((leg) =>
            buildTrips(
              trades.filter((t) => t.positionSide === leg).map(asTripFill),
              spec,
              scope,
              account.costMethod,
              leg,
            ),
          )
        : buildTrips(trades.map(asTripFill), spec, scope, account.costMethod, 'net')
    tripCache.set(key, { key: stamp, value })
    return value
  }

  const groupsOf = (accountId?: string): GroupResult[] => {
    const out: GroupResult[] = []
    for (const key of data.groups.keys()) {
      const [id, instrument] = splitPair(key)
      if (accountId && id !== accountId) continue
      const account = data.accounts.get(id)
      const result = account ? group(account, instrument) : null
      if (result) out.push(result)
    }
    return out
  }

  /**
   * 不足一个数量步长的零头当作平了（#407 跟进：现货买 0.001 扣手续费后剩 0.00099899001，平 0.00099899 后留下 0.00000000001，
   * 交易所下不了这么小的单，表里却是一行「多头 0」）。步长是 0（不校验）的品种照旧。
   * 只认现货（同 trips.ts）：合约、股票报多少就持有多少。目录里的最小下单量可能比成交场所的大（两处行情源、步长调过），
   * 当零头抹掉会显示空仓、标「与交易所不符」，对账还会每次再补一笔。
   */
  const isDust = (accountId: string, instrument: string, qty: string): boolean => {
    const spec = data.instruments.get(instrument)
    const floor = dec(spec?.kind === 'spot' ? floorOf(spec, data.accounts.get(accountId)) : '0')
    const size = dec(qty).abs()
    return floor.gt(0) && size.gt(0) && size.lt(floor)
  }

  const positions = (accountId?: string): PositionRow[] =>
    groupsOf(accountId).flatMap((g) =>
      g.legs
        .filter((l) => l.result.position.lots.length > 0 || l.result.matches.length > 0)
        .map((l) => {
          const flat = isDust(g.accountId, g.instrument, l.result.position.qty)
          return {
            accountId: g.accountId,
            instrument: g.instrument,
            leg: l.leg,
            qty: flat ? '0' : l.result.position.qty,
            avgPrice: flat ? null : l.result.position.avgPrice,
            lots: flat ? [] : l.result.position.lots,
            realizedPnl: l.result.realizedPnl,
            fees: l.result.fees,
          }
        }),
    )

  /** 一笔笔交易（进行中的也在），按开仓时间排。归档账户的也在，要不要排除由调用方定（同 matches）。 */
  const trips = (accountId?: string, instrument?: string): Trip[] => {
    const out: Trip[] = []
    for (const key of data.groups.keys()) {
      const [id, symbol] = splitPair(key)
      if ((accountId && id !== accountId) || (instrument && symbol !== instrument)) continue
      const account = data.accounts.get(id)
      if (account) out.push(...groupTrips(account, symbol))
    }
    return out.sort((a, b) => a.openTime - b.openTime || (a.id < b.id ? -1 : 1))
  }

  const matches = (accountId?: string, instrument?: string): MatchRow[] =>
    groupsOf(accountId)
      .filter((g) => !instrument || g.instrument === instrument)
      .flatMap((g) =>
        g.legs.flatMap((l) =>
          l.result.matches.map((m) => ({ ...m, accountId: g.accountId, instrument: g.instrument, leg: l.leg })),
        ),
      )
      .sort((a, b) => a.closeTime - b.closeTime)

  const sumInto = (into: Map<string, ReturnType<typeof dec>>, list: readonly Money[], sign = 1) => {
    for (const money of list) {
      const amount = dec(money.amount)
      into.set(money.currency, (into.get(money.currency) ?? ZERO).plus(sign < 0 ? amount.negated() : amount))
    }
  }
  const moneyList = (map: Map<string, ReturnType<typeof dec>>): Money[] =>
    [...map]
      .filter(([, a]) => !a.isZero())
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([currency, amount]) => ({ currency, amount: canon(amount) }))

  function summary(accountId: string): AccountSummary | null {
    const account = data.accounts.get(accountId)
    if (!account) return null
    const pnl = new Map<string, ReturnType<typeof dec>>()
    const fees = new Map<string, ReturnType<typeof dec>>()
    const flows = new Map<string, ReturnType<typeof dec>>()
    for (const g of groupsOf(accountId)) {
      for (const l of g.legs) {
        sumInto(pnl, l.result.realizedPnl)
        sumInto(fees, l.result.fees)
      }
    }
    for (const flow of data.cashflows.values()) {
      if (flow.accountId !== accountId || data.batches.get(flow.batchId)?.state !== 'applied') continue
      sumInto(flows, [{ currency: flow.currency, amount: flow.amount }])
    }
    const own = (map: Map<string, ReturnType<typeof dec>>) => map.get(account.currency) ?? ZERO
    return {
      accountId,
      currency: account.currency,
      balance: canon(own(flows).plus(own(pnl)).minus(own(fees))),
      closedPnl: moneyList(pnl),
      fees: moneyList(fees),
      cashflows: moneyList(flows),
    }
  }

  /** 某品种的浮动盈亏，最新价来自调用方；没有最新价就是 null（不猜）。 */
  const unrealized = (accountId: string, instrument: string, last: string | null): Money | null => {
    const account = data.accounts.get(accountId)
    const spec = specOf(instrument, account)
    const result = account && spec ? group(account, instrument) : null
    if (!result || !spec) return null
    let total = ZERO
    let currency = ''
    for (const l of result.legs) {
      const one = unrealizedPnl(l.result.position, spec, last)
      if (one) {
        total = total.plus(dec(one.amount))
        currency = one.currency
      }
    }
    return currency ? { currency, amount: canon(total) } : null
  }

  return { positions, matches, trips, summary, unrealized, stats }
}

export type Derivation = ReturnType<typeof createDerivation>
