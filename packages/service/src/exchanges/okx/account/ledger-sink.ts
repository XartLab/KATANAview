// SPDX-License-Identifier: AGPL-3.0-only
// OKX 账户 → 台账的回报（#1459，规格 #1455）：账户管理器把「交易所现在说了什么」换成与场所无关的回报，交给交易模块里的网关写台账
// （网关是台账唯一的写者，决策记录 0029；这里只出数据，不碰台账）。数量保持交易所的单位（永续是张），不换算。
import type {
  ExchangeIdentity,
  ReportedFill,
  ReportedOrder,
  ReportedPosition,
  VenueIncrement,
  VenueSnapshot,
} from '@katanaview/execution'
import type { AccountFill, AccountOrder, AccountState } from '@katanaview/market/wire'
import type { ConnectionEnv } from './credentials.ts'

/** 交易模块给账户管理器的接口：写入是同步的，调用方不等结果（台账没准备好时由交易模块排队）。 */
export type ExchangeLedgerSink = {
  /** state 为 ensure：验过密钥但还没连，账户进台账、标断开（已有的不动）。 */
  link(identity: ExchangeIdentity, state: 'connected' | 'disconnected' | 'ensure', hedge: boolean): void
  snapshot(identity: ExchangeIdentity, data: VenueSnapshot): void
  update(identity: ExchangeIdentity, data: VenueIncrement): void
}

export const identityOf = (uid: string, env: ConnectionEnv): ExchangeIdentity => ({
  provider: 'okx',
  ref: `okx:${uid}:${env}`,
  env,
  name: `OKX ${uid}`,
  currency: 'USDT',
})

/** 数字写成不带指数的十进制字符串（台账只认普通十进制写法）。 */
export const decimalOf = (value: number): string =>
  value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 })

/** 双向持仓模式（long_short_mode）：成交没有方向腿，台账这一版不对齐持仓。 */
export const isHedge = (config: AccountState['config']): boolean => config?.positionMode === 'long_short_mode'

const ORDER_STATES: Record<string, ReportedOrder['state']> = {
  live: 'working',
  partially_filled: 'partial',
  filled: 'filled',
  canceled: 'canceled',
  mmp_canceled: 'canceled',
}

const TIF: Record<string, string> = { post_only: 'post_only', fok: 'fok', ioc: 'ioc', optimal_limit_ioc: 'ioc' }

export function reportedOrder(order: AccountOrder): ReportedOrder | null {
  if (!order.ref) return null
  return {
    exchangeOrderId: order.id,
    clientId: order.clientId || null,
    instrument: order.ref,
    side: order.side,
    type: order.kind === 'market' ? 'market' : 'limit',
    tif: TIF[order.kind] ?? null,
    // 认不得的终态（OKX 以后加的）按撤销记：台账只有六个状态，不留「未知」
    state: ORDER_STATES[order.state] ?? 'canceled',
    qty: decimalOf(order.size),
    price: order.price === null ? null : decimalOf(order.price),
    filledQty: decimalOf(order.filled),
    avgPrice: order.avgFillPrice === null ? null : decimalOf(order.avgFillPrice),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    external: order.external,
  }
}

export function reportedFill(fill: AccountFill): ReportedFill | null {
  if (!fill.ref) return null
  return {
    execId: fill.tradeId,
    exchangeOrderId: fill.orderId || null,
    instrument: fill.ref,
    side: fill.side,
    qty: decimalOf(fill.size),
    price: decimalOf(fill.price),
    time: fill.time,
    fee: fill.fee !== 0 && fill.feeCcy ? { amount: decimalOf(fill.fee), currency: fill.feeCcy } : null,
    liquidity: fill.liquidity === 'unknown' ? null : fill.liquidity,
  }
}

const present = <T>(item: T | null): item is T => item !== null

export function reportedPositions(state: AccountState): ReportedPosition[] {
  return state.positions.flatMap((position) =>
    position.ref
      ? [
          {
            instrument: position.ref,
            qty: decimalOf(position.side === 'long' ? position.size : -position.size),
            avgPrice: position.avgPrice === null ? null : decimalOf(position.avgPrice),
          },
        ]
      : [],
  )
}

export function snapshotOf(state: AccountState, at: number): VenueSnapshot {
  return {
    orders: state.orders.map(reportedOrder).filter(present),
    fills: state.fills.map(reportedFill).filter(present),
    positions: reportedPositions(state),
    hedge: isHedge(state.config),
    at,
  }
}

export function incrementOf(
  orders: readonly AccountOrder[],
  fills: readonly AccountFill[],
  hedge: boolean,
): VenueIncrement {
  return { orders: orders.map(reportedOrder).filter(present), fills: fills.map(reportedFill).filter(present), hedge }
}
