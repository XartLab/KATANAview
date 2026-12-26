// SPDX-License-Identifier: AGPL-3.0-only
// OKX 账户 → 台账的回报（#1459，规格 #1455）：账户管理器把「交易所现在说了什么」换成与场所无关的回报，交给交易模块里的网关写台账
// （网关是台账唯一的写者，决策记录 0029；这里只出数据，不碰台账）。
// 数量一律换成基础币再交出去，与回放一致（用 ../mapping.ts 的 baseAmount：永续 张数 × ctVal，反向合约再 ÷ 价格）；
// 目录里没有的品种换算不了，那一条不报（不猜单位），成交下一次同步会按成交号补上。
import type {
  ExchangeIdentity,
  ReportedBalances,
  ReportedFill,
  ReportedOrder,
  ReportedPosition,
  VenueIncrement,
  VenueSnapshot,
} from '@katanaview/execution'
import type { AccountFill, AccountOrder, AccountState } from '@katanaview/market/wire/account'
import { baseAmount, type OkxMeta } from '../mapping.ts'
import type { ConnectionEnv } from './credentials.ts'

/** 品种 ref → 换算要的东西（面值、是否反向）。 */
export type MetaByRef = ReadonlyMap<string, OkxMeta>

/** 交易模块给账户管理器的接口：写入是同步的，调用方不等结果（台账没准备好时由交易模块排队）。 */
export type ExchangeLedgerSink = {
  link(identity: ExchangeIdentity, state: 'connected' | 'disconnected', hedge: boolean): void
  snapshot(identity: ExchangeIdentity, data: VenueSnapshot): void
  update(identity: ExchangeIdentity, data: VenueIncrement): void
  /**
   * 这批增量里还没有 actualSide 的括号单算法单客户端号（要去 order-algo 查的）；台账还没准备好或不可用是空。
   * 排在前面已经交出去的写入之后才答（和它们走同一条队），所以答的是它们写完以后的样子（#2341）。
   */
  unresolvedSides(identity: ExchangeIdentity, data: Pick<VenueIncrement, 'orders' | 'fills'>): Promise<string[]>
  /** 同 unresolvedSides，马上答：先把已经交出去的写完。handOver 里用。 */
  unresolvedNow(identity: ExchangeIdentity, data: Pick<VenueIncrement, 'orders' | 'fills'>): string[]
  /** 自己排着回报的账户管理器在这里登记；收到推送就直接交的不用。 */
  addSource(source: ReportSource): void
}

export type ReportSource = {
  /** 台账这边要动手（下单、关服务……）之前叫：手里还排着的回报当场全部交出来，不许等下一轮。 */
  handOver(): void
  /** 还有排着的、自己正往台账交，等一等就有。 */
  waiting(): boolean
  /** 连着的账户到这一刻收到的都交了；没连上、读不到品种目录、还在查触发边的是 false。没有接着的账户是 true。 */
  caughtUp(): boolean
}

export const identityOf = (uid: string, env: ConnectionEnv): ExchangeIdentity => ({
  provider: 'okx',
  ref: `okx:${uid}:${env}`,
  env,
  name: `OKX ${uid}`,
  currency: 'USDT',
})

/** 数字写成不带指数的十进制字符串（台账只认普通十进制写法）。 */
export function decimalOf(value: number): string {
  const text = String(value)
  // 带指数、小数超过 20 位的才要它来写：toLocaleString 每次都新建格式器，成交成批到时光它就要几百毫秒
  return /e|\.\d{21}/.test(text)
    ? value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 })
    : text
}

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

/** 把 OKX 的数量换成基础币；换不了（目录里没有、反向合约没有价格）是 null。 */
function inBase(metas: MetaByRef, ref: string, size: number, price: number | null): number | null {
  const meta = metas.get(ref)
  if (!meta) return null
  const base = baseAmount(meta, size, price ?? 0)
  return size > 0 && base <= 0 ? null : base
}

export function reportedOrder(order: AccountOrder, metas: MetaByRef): ReportedOrder | null {
  if (!order.ref) return null
  const price = order.price ?? order.avgFillPrice
  const qty = inBase(metas, order.ref, order.size, price)
  const filled = inBase(metas, order.ref, order.filled, order.avgFillPrice ?? price)
  if (qty === null || filled === null) return null
  return {
    exchangeOrderId: order.id,
    clientId: order.clientId || null,
    instrument: order.ref,
    side: order.side,
    type: order.kind === 'market' ? 'market' : 'limit',
    tif: TIF[order.kind] ?? null,
    // 认不得的终态（OKX 以后加的）按撤销记：台账只有六个状态，不留「未知」
    state: ORDER_STATES[order.state] ?? 'canceled',
    qty: decimalOf(qty),
    price: order.price === null ? null : decimalOf(order.price),
    filledQty: decimalOf(filled),
    avgPrice: order.avgFillPrice === null ? null : decimalOf(order.avgFillPrice),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    external: order.external,
  }
}

export function reportedFill(fill: AccountFill, metas: MetaByRef): ReportedFill | null {
  if (!fill.ref) return null
  const qty = inBase(metas, fill.ref, fill.size, fill.price)
  if (qty === null) return null
  return {
    execId: fill.tradeId,
    exchangeOrderId: fill.orderId || null,
    clientId: fill.clientId || null,
    instrument: fill.ref,
    side: fill.side,
    qty: decimalOf(qty),
    price: decimalOf(fill.price),
    time: fill.time,
    fee: fill.fee !== 0 && fill.feeCcy ? { amount: decimalOf(fill.fee), currency: fill.feeCcy } : null,
    liquidity: fill.liquidity === 'unknown' ? null : fill.liquidity,
  }
}

const present = <T>(item: T | null): item is T => item !== null

export function reportedPositions(state: AccountState, metas: MetaByRef): ReportedPosition[] {
  return state.positions.flatMap((position) => {
    if (!position.ref) return []
    const size = inBase(metas, position.ref, position.size, position.avgPrice)
    if (size === null) return []
    return [
      {
        instrument: position.ref,
        qty: decimalOf(position.side === 'long' ? size : -size),
        avgPrice: position.avgPrice === null ? null : decimalOf(position.avgPrice),
      },
    ]
  })
}

/** 余额与权益（数字写成十进制字符串）；还没读到余额（总权益没有、也没有币种）是 null。 */
export function reportedBalances(state: Pick<AccountState, 'equityUsd' | 'balances'>): ReportedBalances | null {
  if (state.equityUsd === null && state.balances.length === 0) return null
  return {
    equityUsd: state.equityUsd === null ? null : decimalOf(state.equityUsd),
    items: state.balances.map((item) => ({
      ccy: item.ccy,
      equity: decimalOf(item.equity),
      cash: decimalOf(item.cash),
      available: decimalOf(item.available),
      frozen: decimalOf(item.frozen),
      equityUsd: decimalOf(item.equityUsd),
    })),
  }
}

export function snapshotOf(state: AccountState, metas: MetaByRef, at: number): VenueSnapshot {
  // REST /trade/fills 只有 clOrdId、没有 algoClOrdId：括号单触发出来的单（没有 clOrdId）的成交客户端号是空的，挂不上任何委托。
  // 同一份快照的委托里有这张单的 algoClOrdId（映射进了 clientId），按交易所委托号回填（#2341）。
  const clientOfOrder = new Map(state.orders.flatMap((order) => (order.clientId ? [[order.id, order.clientId]] : [])))
  return {
    orders: state.orders.map((order) => reportedOrder(order, metas)).filter(present),
    fills: state.fills
      .map((fill) =>
        reportedFill(fill.clientId ? fill : { ...fill, clientId: clientOfOrder.get(fill.orderId) ?? '' }, metas),
      )
      .filter(present),
    positions: reportedPositions(state, metas),
    balances: reportedBalances(state),
    level: state.config?.level ?? null,
    hedge: isHedge(state.config),
    at,
  }
}

export function incrementOf(
  orders: readonly AccountOrder[],
  fills: readonly AccountFill[],
  hedge: boolean,
  metas: MetaByRef,
  balances: ReportedBalances | null = null,
): VenueIncrement {
  return {
    balances,
    orders: orders.map((order) => reportedOrder(order, metas)).filter(present),
    fills: fills.map((fill) => reportedFill(fill, metas)).filter(present),
    hedge,
  }
}
