// SPDX-License-Identifier: AGPL-3.0-only
// 引擎的成交进台账：桥的快照（k-atana 引擎的订单、成交、持仓、余额）换成与场所无关的回报，交给交易模块的回报入口（venue-reports.ts），
// 跟 OKX、QMT 账户同一条路写台账（网关仍是台账唯一的写者，决策记录 0029）。台账里引擎账户按 engine:<账户>:<环境> 认，
// 委托的备注是实例号（快照里订单的 strategy_id），订单表、成交表、交易日志都按它分得出是哪个实例。
// 数量换成基础币（乘快照 instruments 的合约乘数），品种 id 换成我们的写法；认不得的品种不报。
import type {
  ExchangeIdentity,
  ReportedFill,
  ReportedOrder,
  ReportedPosition,
  VenueSnapshot,
} from '@katanaview/execution'
import { canon, dec, type InstrumentInput, type OrderState, type OrderType } from '@katanaview/ledger'
import { formatSymbolRef } from '@katanaview/market/catalog'
import type { EngineSnapshot } from '@katanaview/market/wire/engine'
import { ashareSpecFor } from '../exchanges/qmt/spec.ts'

/** 真钱的执行端；其余（sandbox、replay、okx-demo）记模拟。 */
const LIVE_EXEC = new Set(['okx-live', 'gateway'])

const STATES: Record<string, OrderState> = {
  ACCEPTED: 'working',
  TRIGGERED: 'working',
  PENDING_UPDATE: 'working',
  PENDING_CANCEL: 'working',
  PARTIALLY_FILLED: 'partial',
  FILLED: 'filled',
  CANCELED: 'canceled',
  REJECTED: 'rejected',
  DENIED: 'rejected',
  EXPIRED: 'expired',
}

const TYPES: Record<string, OrderType> = {
  MARKET: 'market',
  LIMIT: 'limit',
  STOP_MARKET: 'stop',
  STOP_LIMIT: 'stop_limit',
}

const USD_LIKE = new Set(['USD', 'USDT', 'USDC'])

const plain = (value: string): string => canon(dec(value))

/** Nautilus 的品种 id（BTC-USDT-SWAP.OKX、600519.XSHG）→ 我们的品种 id 与规格；认不得是 null。 */
export function engineInstrument(
  instrumentId: string,
  tickSize: string | null,
): { ref: string; spec: InstrumentInput } | null {
  const dot = instrumentId.lastIndexOf('.')
  if (dot <= 0) return null
  const symbol = instrumentId.slice(0, dot)
  const venue = instrumentId.slice(dot + 1)
  if (venue === 'XSHG' || venue === 'XSHE' || venue === 'BJSE') {
    const spec = ashareSpecFor(instrumentId)
    return spec ? { ref: instrumentId, spec } : null
  }
  if (venue !== 'OKX') return null
  const parts = symbol.split('-')
  const perp = parts.length === 3 && parts[2] === 'SWAP'
  if (!(perp || parts.length === 2)) return null
  const [base, quote] = parts
  const ref = formatSymbolRef(`${base}${quote}`, 'OKX', perp ? 'perp' : 'spot')
  return {
    ref,
    spec: {
      ref,
      kind: perp ? 'linear' : 'spot',
      base,
      quote,
      ...(tickSize ? { tickSize: plain(tickSize) } : {}),
      contractSize: '1',
      qtyStep: '0',
    },
  }
}

export function engineIdentity(snapshot: EngineSnapshot): ExchangeIdentity | null {
  const account = snapshot.account.accountId
  if (!account) return null
  const env = LIVE_EXEC.has(snapshot.engine.exec) ? 'live' : 'demo'
  return {
    provider: 'engine',
    ref: `engine:${account}:${env}`,
    env,
    name: `Engine ${account}`,
    currency: snapshot.account.balances[0]?.currency ?? 'USDT',
  }
}

/** 一帧快照 → 回报与要登记的品种规格；没有账户号的帧（引擎还没起好）是 null。 */
export function engineReport(
  snapshot: EngineSnapshot,
  at: number,
): { identity: ExchangeIdentity; data: VenueSnapshot; specs: InstrumentInput[] } | null {
  const identity = engineIdentity(snapshot)
  if (!identity) return null
  const known = new Map<string, { ref: string; spec: InstrumentInput; multiplier: string }>()
  for (const item of snapshot.instruments) {
    const mapped = engineInstrument(item.instrumentId, item.priceIncrement)
    if (mapped) known.set(item.instrumentId, { ...mapped, multiplier: item.multiplier })
  }
  const base = (instrumentId: string, qty: string) => {
    const found = known.get(instrumentId)
    return found ? canon(dec(qty).times(dec(found.multiplier))) : null
  }
  const orders: ReportedOrder[] = []
  for (const order of snapshot.orders) {
    const found = known.get(order.instrumentId)
    const state = STATES[order.orderStatus]
    const qty = base(order.instrumentId, order.quantity)
    const filled = base(order.instrumentId, order.filledQty)
    if (!found || !state || qty === null || filled === null) continue
    const side = order.orderSide === 'BUY' ? 'buy' : 'sell'
    const time = order.tsLast ?? at
    orders.push({
      exchangeOrderId: order.clientOrderId,
      clientId: null,
      instrument: found.ref,
      side,
      type: TYPES[order.orderType] ?? 'limit',
      tif: null,
      state,
      qty,
      price: order.price === null ? null : plain(order.price),
      filledQty: filled,
      avgPrice: order.avgPx === null ? null : plain(order.avgPx),
      createdAt: time,
      updatedAt: time,
      external: false,
      strategy: true,
      note: order.strategyId,
    })
  }
  const fills: ReportedFill[] = []
  for (const fill of snapshot.fills) {
    const found = known.get(fill.instrumentId)
    const qty = base(fill.instrumentId, fill.lastQty)
    if (!found || qty === null) continue
    fills.push({
      execId: fill.tradeId,
      exchangeOrderId: fill.clientOrderId,
      instrument: found.ref,
      side: fill.orderSide === 'BUY' ? 'buy' : 'sell',
      qty,
      price: plain(fill.lastPx),
      time: fill.tsEvent ?? at,
      // 交易所的符号是付出为负（venue-reports 再取反记成扣费为正）；Nautilus 的手续费是付出为正
      fee:
        fill.commission === null || !fill.commissionCurrency
          ? null
          : { amount: canon(dec(fill.commission).negated()), currency: fill.commissionCurrency },
      liquidity: null,
    })
  }
  const net = new Map<string, ReportedPosition>()
  // 引擎只列现有策略的品种规格：实例删了、仓还留着时，仓位行在而规格不在
  const unsized = new Set<string>()
  for (const position of snapshot.positions) {
    const found = known.get(position.instrumentId)
    const qty = base(position.instrumentId, position.quantity)
    if (position.positionSide === 'FLAT') continue
    if (!found || qty === null) {
      const mapped = engineInstrument(position.instrumentId, null)
      // 现货不对账，缺规格也不算不符
      if (mapped && mapped.spec.kind !== 'spot') unsized.add(mapped.ref)
      continue
    }
    const signed = position.positionSide === 'SHORT' ? dec(qty).negated() : dec(qty)
    const prior = net.get(found.ref)
    net.set(found.ref, {
      instrument: found.ref,
      qty: canon(prior ? dec(prior.qty).plus(signed) : signed),
      avgPrice: position.avgPxOpen === null ? null : plain(position.avgPxOpen),
    })
  }
  const balances = snapshot.account.balances.map((item) => ({
    ccy: item.currency,
    equity: plain(item.total),
    cash: plain(item.total),
    available: plain(item.free),
    frozen: plain(item.locked),
    // 引擎不报折美元：美元稳定币按 1:1，别的币种不折（记 0，不猜汇率）
    equityUsd: USD_LIKE.has(item.currency) ? plain(item.total) : '0',
  }))
  return {
    identity,
    data: {
      orders,
      fills,
      positions: [...net.values()],
      ...(unsized.size > 0 ? { unsized: [...unsized] } : {}),
      balances: balances.length > 0 ? { equityUsd: null, items: balances } : null,
      hedge: false,
      at,
    },
    specs: [...new Map([...known.values()].map((item) => [item.spec.ref, item.spec])).values()],
  }
}

/** 这一帧值不值得写台账：订单状态与成交变了才写（桥每 0.5 秒一帧，大多没变）。 */
export function reportKey(snapshot: EngineSnapshot): string {
  const orders = snapshot.orders.map((order) => `${order.clientOrderId}:${order.orderStatus}:${order.filledQty}`)
  const last = snapshot.fills.at(-1)?.tradeId ?? ''
  return `${snapshot.account.accountId}|${snapshot.fills.length}|${last}|${orders.join(',')}`
}
