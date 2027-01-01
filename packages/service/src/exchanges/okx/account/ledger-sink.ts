// SPDX-License-Identifier: AGPL-3.0-only
// OKX 账户 → 台账的回报（#1459，规格 #1455）：账户管理器把「交易所现在说了什么」换成与场所无关的回报，交给交易模块里的网关写台账
// （网关是台账唯一的写者，决策记录 0029；这里只出数据，不碰台账）。
// 数量一律换成基础币再交出去，与回放一致（用 ../mapping.ts 的 baseAmount：永续 张数 × ctVal，反向合约再 ÷ 价格）；
// 目录里没有的品种换算不了，那一条不报（不猜单位），成交下一次同步会按成交号补上。
import type {
  ExchangeIdentity,
  FillAudit,
  ReportedAlgo,
  ReportedBalances,
  ReportedCashflow,
  ReportedFill,
  ReportedOrder,
  ReportedPosition,
  VenueIncrement,
  VenueSnapshot,
} from '@katanaview/execution'
import { canon, dec, liquidationDistance, parseDec, type ReconcileGap, type VenuePosition } from '@katanaview/ledger'
import type { AccountFill, AccountOrder, AccountState } from '@katanaview/market/wire/account'
import { baseAmount, type OkxMeta } from '../mapping.ts'
import type { ConnectionEnv } from './credentials.ts'
import { decimalOf } from '../../account-sink.ts'
import { refFromInstId } from './mapping.ts'
import type { OkxAlgoPushRaw, OkxBillRaw } from './types.ts'

/** OKX v5 WS Advance algo orders channel（2026-12-29）：actualSz 是下单量，成交只认 orders。 */
export function reportedAlgo(row: OkxAlgoPushRaw): ReportedAlgo | null {
  const clientId = row.algoClOrdId ?? ''
  if (!clientId && !row.algoId) return null
  const at = Number(row.uTime) || Date.now()
  const { algoId, state, actualSide } = row
  if (state === 'canceled' || state === 'order_failed' || state === 'partially_failed') {
    /* oxlint-disable katana-i18n/no-cjk-literal -- 委托备注是存档文字，不随界面语言变 */
    const note = state === 'canceled' ? '交易所侧已撤销' : `OKX 条件单触发后没有下成单（${state}）`
    /* oxlint-enable katana-i18n/no-cjk-literal */
    return { clientId, algoId, state: state === 'canceled' ? 'canceled' : 'rejected', at, note }
  }
  const effective = state === 'effective' || state === 'partially_effective'
  if (clientId && effective && (actualSide === 'tp' || actualSide === 'sl'))
    return { clientId, state: 'triggered', at, side: actualSide }
  if (state === 'live' || state === 'pause' || effective) return { clientId, algoId, state: 'active', at }
  return null
}

/** 品种 ref → 换算要的东西（面值、是否反向）。 */
export type MetaByRef = ReadonlyMap<string, OkxMeta>

export const identityOf = (uid: string, env: ConnectionEnv): ExchangeIdentity => ({
  provider: 'okx',
  ref: `okx:${uid}:${env}`,
  env,
  name: `OKX ${uid}`,
  currency: 'USDT',
})

/** 交易所没给的那一项记 null，不编数。 */
const reported = (value: number | null | undefined) => (value == null ? null : decimalOf(value))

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
  return size !== 0 && !(Math.abs(base) > 0) ? null : base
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
    ...(order.algoId ? { algoId: order.algoId } : {}),
    ...(order.algoClOrdId ? { algoClOrdId: order.algoClOrdId } : {}),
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
    ...(order.reduceOnly ? { reduceOnly: true } : {}),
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

/** OKX 资金费账单（type=8）转台账资金流水：金额优先取 balChg，逐仓场景回退 posBalChg / pnl（实机待核对）。 */
export function reportedFundingBill(raw: OkxBillRaw): ReportedCashflow | null {
  if (raw.type !== '8') return null
  const billId = raw.billId?.trim()
  const currency = raw.ccy?.trim()
  const instrument = refFromInstId(raw.instId ?? '')
  const time = Number(raw.ts)
  if (!billId || !currency || !instrument || !Number.isSafeInteger(time) || time <= 0) return null
  const amount = [raw.balChg, raw.posBalChg, raw.pnl]
    .map((value) => parseDec(value))
    .find((parsed) => parsed !== null && !parsed.isZero())
  if (!amount) return null
  return {
    dedupeKey: `okx:bill:${billId}`,
    time,
    kind: 'funding',
    currency,
    amount: canon(amount),
    instrument,
  }
}

/**
 * OKX 划转 / 充提账单（type=1）转台账转入转出流水：
 * 取账户余额变动与逐仓保证金变动之和（balChg + posBalChg），
 * 交易账户内部全仓 <-> 逐仓互转时净变动为 0 自动跳过，只保留跨出交易账户边界的净转入 / 净转出。
 */
export function reportedTransferBill(raw: OkxBillRaw): ReportedCashflow | null {
  if (raw.type !== '1') return null
  const billId = raw.billId?.trim()
  const currency = raw.ccy?.trim()
  const time = Number(raw.ts)
  if (!billId || !currency || !Number.isSafeInteger(time) || time <= 0) return null
  const bal = parseDec(raw.balChg)
  const posBal = parseDec(raw.posBalChg)
  if (bal === null && posBal === null) return null
  const net = (bal ?? dec('0')).plus(posBal ?? dec('0'))
  if (net.isZero()) return null
  return {
    dedupeKey: `okx:bill:${billId}`,
    time,
    kind: net.gt(0) ? 'deposit' : 'withdraw',
    currency,
    amount: canon(net),
    instrument: null,
  }
}

const present = <T>(item: T | null): item is T => item !== null

/** 现在全部的持仓。算不出数量的（缺合约规格）只报品种，认不出品种的只报「有」：漏了它们，台账会当成已经平掉。 */
export function reportedPositions(
  state: AccountState,
  metas: MetaByRef,
): Required<Pick<VenueSnapshot, 'positions' | 'unsized' | 'books'>> & Pick<VenueSnapshot, 'positionsUnsure'> {
  const positions: ReportedPosition[] = []
  const books: VenuePosition[] = []
  const hedge = isHedge(state.config)
  const unsized: string[] = []
  let unsure = false
  for (const position of state.positions) {
    if (!position.ref) {
      unsure = true
      continue
    }
    const size = inBase(metas, position.ref, position.qty, position.avgPrice)
    if (size === null) {
      unsized.push(position.ref)
      continue
    }
    const qty = decimalOf(size)
    const avgPrice = position.avgPrice === null ? null : decimalOf(position.avgPrice)
    const mark = reported(position.markPrice)
    const liquidationPrice = reported(position.liquidationPrice)
    if (size !== 0)
      books.push({
        instrument: position.ref,
        mode: position.marginMode === 'isolated' ? 'isolated' : 'cross',
        leg: hedge ? (size > 0 ? 'long' : 'short') : 'net',
        qty,
        avgPrice,
        risk: {
          liquidationPrice,
          marginRatio: reported(position.marginRatio),
          margin: reported(position.margin),
          leverage: reported(position.leverage),
          mark,
          // 强平价、标记价、保证金率出自同一条回报：距离在这里算好，界面照写
          ...liquidationDistance({
            long: size > 0,
            mark,
            liquidationPrice,
            // 给了保证金率就按它定到没到线，没给才拿两个价比
            ...(position.marginRatio == null ? {} : { reached: position.marginRatio <= 1 }),
          }),
        },
      })
    // 同一个合约的全仓、逐仓是两份，台账只记净数
    const same = hedge ? undefined : positions.find((item) => item.instrument === position.ref)
    if (!same) {
      positions.push({ instrument: position.ref, qty, avgPrice })
      continue
    }
    if (dec(qty).abs().gt(dec(same.qty).abs())) same.avgPrice = avgPrice
    same.qty = canon(dec(same.qty).plus(qty))
    same.split = true
  }
  books.sort((a, b) => `${a.instrument}|${a.mode}|${a.leg}`.localeCompare(`${b.instrument}|${b.mode}|${b.leg}`))
  return { positions, books, unsized, ...(unsure ? { positionsUnsure: true } : {}) }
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

/** 重连后这一轮从 /trade/fills 读到的成交：合进旧快照之前的样子，和读到哪里为止。 */
export type FillRound = {
  fills: AccountFill[]
  /** 没给手续费（或没给币种）的成交号；fills 里它们的手续费是 0，不能当真。 */
  feeUnknown: ReadonlySet<string>
  /** 缺关键字段、读不成成交的条数。 */
  unreadable: number
  /** 读不成的里面有不是现货的（认不出品种的也算）。 */
  contractUnreadable: boolean
  /** 开始读的时刻：这以后的成交不归这一轮管。 */
  readAt: number
  /** 怎么停下来的：end 近 3 天的读完了；reached 读过了上次核全的那一刻；capped 到了翻页上限还没读到。 */
  stop: 'end' | 'reached' | 'capped'
  /** 上次核全以后下的、已经结束的委托。 */
  orders: AccountOrder[]
}

/** /trade/fills 给的时段：近 3 天（OKX v5 文档「Get transaction details (last 3 days)」，2026-12-26 核对）。 */
const FILLS_WINDOW_MS = 3 * 24 * 60 * 60 * 1000

/** 本机和交易所的钟最多差多少：差过 30 秒 OKX 就拒收请求（50102），读得到就在这以内。「已核全到」往前留这么多，重叠的再比一遍。 */
export const CLOCK_SLACK_MS = 30_000

/** 两次读之间隔得比近 3 天还久：中间有一段两次都没读到，上次的不能接着用。 */
export const fillsOverlap = (before: number, readAt: number): boolean =>
  readAt - before < FILLS_WINDOW_MS - CLOCK_SLACK_MS

/** 把这一轮的成交换成台账的口径交去核对。换算走和入账同一条路，精度一样，不会比出假差异。 */
export function auditOf(round: FillRound, metas: MetaByRef, heard: readonly string[] = []): FillAudit {
  const fills: FillAudit['fills'][number][] = []
  const unsized: string[] = []
  for (const fill of round.fills) {
    const reported = reportedFill(fill, metas)
    if (!reported) {
      unsized.push(fill.ref ?? fill.instId)
      continue
    }
    fills.push(round.feeUnknown.has(fill.id) ? { ...reported, feeUnknown: true } : reported)
  }
  const oldest = round.fills.reduce((least, fill) => Math.min(least, fill.time), round.readAt)
  const { stop, readAt } = round
  const edge = readAt - FILLS_WINDOW_MS
  const gaps: ReconcileGap[] = []
  if (stop === 'capped') gaps.push({ kind: 'truncated', count: round.fills.length })
  if (unsized.length > 0) gaps.push({ kind: 'no_spec', count: unsized.length, instruments: [...new Set(unsized)] })
  if (round.unreadable > 0) gaps.push({ kind: 'unreadable', count: round.unreadable })
  return {
    // 最早那一毫秒可能只读到一部分，从下一毫秒算起
    from: stop === 'end' ? edge : oldest + 1,
    to: readAt,
    mark: readAt - CLOCK_SLACK_MS,
    edge,
    endpoint: 'GET /api/v5/trade/fills',
    ...(round.contractUnreadable ? { openingUnsure: true } : {}),
    fills,
    gaps,
    heard,
    orders: round.orders.map((order) => reportedOrder(order, metas)).filter((order) => order !== null),
  }
}

/** round 是 unread：挂单、仓位先报，成交还在读。heard 是推送里见过、还没确认入账的成交号。 */
export function snapshotOf(
  state: AccountState,
  metas: MetaByRef,
  at: number,
  read?: FillRound | 'unread',
  heard: readonly string[] = [],
): VenueSnapshot {
  const round = read === 'unread' ? undefined : read
  // 重连补读的历史子单可能已不在账户最近委托里。先交父子关系，成交才能按 ordId 归属。
  const orders = new Map(state.orders.map((order) => [order.id, order]))
  for (const order of round?.orders ?? [])
    if ((order.algoId || order.algoClOrdId) && !orders.has(order.id)) orders.set(order.id, order)
  // REST /trade/fills 只有 clOrdId、没有 algoClOrdId：括号单触发出来的单（没有 clOrdId）的成交客户端号是空的，挂不上任何委托。
  // 同一份快照的委托里有这张单的 algoClOrdId（映射进了 clientId），按交易所委托号回填（#2341）。
  const clientOfOrder = new Map(state.orders.flatMap((order) => (order.clientId ? [[order.id, order.clientId]] : [])))
  // 账户状态只留最近 FILLS_KEEP 笔；这一轮读到的比它多时，多出来的也要入账
  const kept = new Set(state.fills.map((fill) => fill.id))
  const fills = [...(round?.fills ?? []).filter((fill) => !kept.has(fill.id)).reverse(), ...state.fills]
  return {
    orders: [...orders.values()].map((order) => reportedOrder(order, metas)).filter(present),
    fills: fills
      .map((fill) =>
        reportedFill(fill.clientId ? fill : { ...fill, clientId: clientOfOrder.get(fill.orderId) ?? '' }, metas),
      )
      .filter(present),
    ...reportedPositions(state, metas),
    balances: reportedBalances(state),
    level: state.config?.level ?? null,
    hedge: isHedge(state.config),
    ...(round ? { audit: auditOf(round, metas, heard) } : {}),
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
