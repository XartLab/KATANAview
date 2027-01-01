// SPDX-License-Identifier: AGPL-3.0-only
import {
  type PositionRow,
  type Clock,
  type JournalRow,
  type Account,
  type AccountSnapshot,
  type Cashflow,
  type DailyPnl,
  type DayWindow,
  type EquityReading,
  type InstrumentSpec,
  type Order,
  type Side,
  type Trade,
  type BookLeaf,
  type Prices,
  computeDailyPnl,
  dayWindow,
  exitLegOf,
  D,
  dec,
  ZERO,
  type Dec,
  pnlCurrency,
} from '@katanaview/ledger'
import type { Message } from '../types.ts'
import {
  consecutiveLosses,
  exposureOf,
  growsPosition,
  openingOrderIds,
  restingEntries,
  topShare,
  type Exposure,
} from './metrics.ts'
import { LIMIT_INFO, NEAR_RATIO, type Level, type Limit } from './types.ts'

// 限额的使用度、三档（正常 / 接近 / 越限）和事前投影（决策记录 0021）。纯函数；价格与时钟由调用方给：
// 回放账户的价格必须是回放场所的最新价，不是实时行情，所以引擎自己不取价。

export type EvalContext = {
  account: Account
  limits: readonly Limit[]
  rows: readonly JournalRow[]
  /** 这个账户的持仓行与委托、成交（别的账户的会被忽略）。 */
  positions: readonly PositionRow[]
  orders: readonly Order[]
  trades: readonly Trade[]
  leaves: readonly BookLeaf[]
  specs: ReadonlyMap<string, InstrumentSpec>
  /** 日亏估浮动用的价（标记价、最新价里亏得多的）；敞口、集中度的价已经在 leaves 里。 */
  lossPrices: Prices
  /** 账户快照（用于取今日起点权益与部分权益兜底）。 */
  snapshots?: readonly AccountSnapshot[]
  /** 账户资金流水（出入金扣除、资金费逐笔计入）。 */
  cashflows?: readonly Cashflow[]
  /** 当前账户总权益读数；拿不到是 null（退回分项兜底）。 */
  currentEquity?: EquityReading | null
  clock: Clock
  /** 账户的「现在」（毫秒）：回放账户是回放时刻，别的是系统时间。 */
  now: number
}

export type LimitStatus = {
  limit: Limit
  /** 当前值（金额 / 笔数 / 百分比数字）；不适用是 null。 */
  current: string | null
  /** 当前值 ÷ 限额；不适用是 null。 */
  usage: number | null
  level: Level
  /** false：现在算不出或没有意义（例如只有一个品种时的集中度），level 是 ok，note 写原因。 */
  applicable: boolean
  note: Message | null
}

export type AccountEvaluation = {
  window: DayWindow
  pnl: DailyPnl
  lossStreak: number
  /** 今日开仓成交的委托数加还挂着的开仓单数。 */
  tradeCount: number
  exposure: Exposure
  top: { instrument: string; share: number } | null
  statuses: LimitStatus[]
  /** 当前值有没有缺行情的部分（缺了就是估算不全，界面要写出来）。 */
  incomplete: boolean
}

export const levelOf = (usage: number): Level => (usage >= 1 ? 'breached' : usage >= NEAR_RATIO ? 'near' : 'ok')

const ratio = (current: Dec, limit: Dec): number => (limit.isZero() ? 0 : current.div(limit).toNumber())

function netOf(positions: readonly PositionRow[], accountId: string, instrument: string): Dec {
  let total = ZERO
  for (const row of positions)
    if (row.accountId === accountId && row.instrument === instrument) total = total.plus(dec(row.qty))
  return total
}

export function evaluateAccount(ctx: EvalContext): AccountEvaluation {
  const { account } = ctx
  const window = dayWindow(ctx.clock, ctx.now)
  const pnl = computeDailyPnl({
    account,
    currentEquity: ctx.currentEquity ?? null,
    snapshots: ctx.snapshots ?? [],
    cashflows: ctx.cashflows ?? [],
    rows: ctx.rows,
    positions: ctx.positions,
    trades: ctx.trades,
    specs: ctx.specs,
    prices: ctx.lossPrices,
    window,
    now: ctx.now,
  })
  const exposure = exposureOf(ctx.leaves, account)
  const top = topShare(exposure)
  const counted = openingOrderIds(ctx.trades, account, window)
  const resting = restingEntries(
    ctx.orders,
    account,
    window,
    (instrument) => netOf(ctx.positions, account.id, instrument),
    counted,
  )
  const tradeCount = counted.size + resting.length
  const lossStreakFor = (threshold: Dec) => consecutiveLosses(ctx.rows, account, window, threshold)
  const statuses = ctx.limits
    .filter((limit) => limit.accountId === account.id)
    .map((limit): LimitStatus => {
      const limitValue = dec(limit.value)
      const done = (current: Dec | number | null, note: Message | null = null): LimitStatus => {
        if (current === null) return { limit, current: null, usage: null, level: 'ok', applicable: false, note }
        const value = typeof current === 'number' ? new D(current) : current
        const usage = ratio(value, limitValue)
        return { limit, current: value.toFixed(), usage, level: levelOf(usage), applicable: true, note }
      }
      switch (limit.kind) {
        case 'dailyLoss':
          return done(pnl.dailyLoss)
        case 'dailyProfit':
          return done(pnl.dailyProfit)
        case 'consecutiveLosses':
          return done(lossStreakFor(dec(limit.lossThreshold ?? '0')))
        case 'maxTrades':
          return done(tradeCount)
        case 'grossExposure':
          return done(exposure.gross)
        case 'topConcentration':
          return top
            ? done(dec(String(top.share * 100)))
            : done(null, /*i18n*/ { id: 'execution.risk.fewInstruments', message: '仓位不到两个品种，暂不适用' })
      }
    })
  return {
    window,
    pnl,
    lossStreak: lossStreakFor(ZERO),
    tradeCount,
    exposure,
    top,
    statuses,
    incomplete: pnl.basis === 'fallback' || pnl.missing.length > 0 || exposure.unpriced > 0,
  }
}

// ---- 事前：这张单成交后 ----

export type OrderIntent = {
  instrument: string
  side: Side
  qty: Dec
  /** 参照价：限价单是限价，止损单是触发价，市价单是最新价；没有是 null。 */
  price: string | null
  spec: InstrumentSpec
}

/**
 * 这张单会不会加仓（只许减仓要拦的）：同向或空仓上的单会；反向的单只能平掉现有持仓扣去已挂的反向单，超出的部分算加仓（连反手一起拦，照 ATAS）。
 * resting 是该品种还挂着的、不是出场单的同向委托的剩余量：它们已经占了可平的额度。
 */
export function increasesPosition(intent: Pick<OrderIntent, 'side' | 'qty'>, net: Dec, resting: Dec): boolean {
  if (net.isZero() || growsPosition(intent.side, net)) return true
  return intent.qty.gt(net.abs().minus(resting))
}

/** 该品种还挂着的、不是出场单的、和 side 同向的委托的剩余量；excludeId 是改单时的那张委托自己。 */
export function restingSameSideQty(
  orders: readonly Order[],
  accountId: string,
  instrument: string,
  side: Side,
  excludeId?: string,
): Dec {
  let total = ZERO
  for (const order of orders) {
    if (order.accountId !== accountId || order.instrument !== instrument || order.side !== side) continue
    if (order.id === excludeId) continue
    if (order.state !== 'working' && order.state !== 'partial') continue
    if (exitLegOf(order) !== null) continue
    total = total.plus(dec(order.qty).minus(dec(order.filledQty)))
  }
  return total
}

export type PretradeVerdict = { ok: true } | { ok: false; limit: Limit; message: Message }

const valueText = (limit: Limit, account: Account): string => {
  const unit = LIMIT_INFO[limit.kind].unit
  return unit === 'money' ? `${limit.value} ${account.currency}` : unit === 'percent' ? `${limit.value}%` : limit.value
}
const round2 = (value: Dec) => value.decimalPlaces(2).toFixed()

/** 事前型限额（最大笔数、总名义敞口、Top-1 集中度）：动作是「只许减仓」的才拦；不会加仓的单一律放行。 */
export function checkPretrade(ctx: EvalContext, intent: OrderIntent, evaluation: AccountEvaluation): PretradeVerdict {
  const { account } = ctx
  const net = netOf(ctx.positions, account.id, intent.instrument)
  const increases = increasesPosition(
    intent,
    net,
    restingSameSideQty(ctx.orders, account.id, intent.instrument, intent.side),
  )
  if (!increases) return { ok: true }
  const inflight = ctx.leaves
    .filter((leaf) => leaf.account.id === account.id && leaf.instrument === intent.instrument)
    .reduce((sum, leaf) => sum.plus(dec(leaf.inflight)), ZERO)
  const signed = intent.side === 'buy' ? intent.qty : intent.qty.negated()
  for (const limit of ctx.limits) {
    if (limit.accountId !== account.id || limit.action !== 'reduceOnly') continue
    const name = LIMIT_INFO[limit.kind].name
    const limitValue = dec(limit.value)
    if (limit.kind === 'maxTrades') {
      const after = evaluation.tradeCount + 1
      if (dec(String(after)).gt(limitValue))
        return {
          ok: false,
          limit,
          message: /*i18n*/ {
            id: 'execution.risk.maxTradesBlock',
            message: '{name} {value} 笔：今日已有 {tradeCount} 笔开仓（含挂着的），这张单会是第 {after} 笔',
            values: { name, value: limit.value, tradeCount: evaluation.tradeCount, after },
          },
        }
      continue
    }
    if (limit.kind !== 'grossExposure' && limit.kind !== 'topConcentration') continue
    // 这个品种的市值算不进账户币种（币本位反向合约等）：不在敞口里，也就不判。
    if (pnlCurrency(intent.spec) !== account.currency) continue
    const price = intent.price
    if (price === null)
      return {
        ok: false,
        limit,
        message: /*i18n*/ {
          id: 'execution.risk.noPriceForExposure',
          message: '{name} {value}：{instrument} 没有最新价，算不出这张单的敞口',
          values: { name, value: valueText(limit, account), instrument: intent.instrument },
        },
      }
    const worstNet = net.plus(inflight).plus(signed)
    const after = worstNet.abs().times(dec(intent.spec.contractSize)).times(dec(price))
    const before = evaluation.exposure.byInstrument.get(intent.instrument) ?? ZERO
    const grossAfter = evaluation.exposure.gross.minus(before).plus(after)
    if (limit.kind === 'grossExposure') {
      if (grossAfter.gt(limitValue))
        return {
          ok: false,
          limit,
          message: /*i18n*/ {
            id: 'execution.risk.grossAfter',
            message: '{name} {value}：这张单成交后会到 {after} {currency}（估算）',
            values: { name, value: valueText(limit, account), after: round2(grossAfter), currency: account.currency },
          },
        }
      continue
    }
    const values = new Map(evaluation.exposure.byInstrument)
    values.set(intent.instrument, after)
    let best: { instrument: string; value: Dec } | null = null
    let count = 0
    for (const [instrument, value] of values) {
      if (!value.gt(0)) continue
      count += 1
      if (!best || value.gt(best.value)) best = { instrument, value }
    }
    if (count < 2 || !best || best.instrument !== intent.instrument || grossAfter.isZero()) continue
    const share = best.value.div(grossAfter).times(100)
    if (share.gt(limitValue))
      return {
        ok: false,
        limit,
        message: /*i18n*/ {
          id: 'execution.risk.shareAfter',
          message: '{name} {value}：这张单成交后 {instrument} 会占 {share}%（估算）',
          values: {
            name,
            value: valueText(limit, account),
            instrument: intent.instrument,
            share: share.decimalPlaces(1).toFixed(),
          },
        },
      }
  }
  return { ok: true }
}
