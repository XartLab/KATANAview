// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 委托备注是存档文字，不随界面语言变 */
// 桥的数据 → 台账回报（venue-reports.ts 的 Reported*）。品种 id 用我们自己的写法「代码.交易所」（600519.XSHG、决策记录 0044），
// 桥与 QMT 用 xtquant 的写法「代码.SH / SZ / BJ」。
import type {
  ExchangeIdentity,
  ReportedBalances,
  ReportedFill,
  ReportedOrder,
  ReportedPosition,
  VenueSnapshot,
} from '@katanaview/execution'
import type { BridgeAsset, BridgeOrder, BridgePosition, BridgeSnapshot, BridgeTrade } from './protocol.ts'

const SUFFIX: Record<string, string> = { SH: 'XSHG', SZ: 'XSHE', BJ: 'BJSE' }
const BACK: Record<string, string> = { XSHG: 'SH', XSHE: 'SZ', BJSE: 'BJ' }

/** 603000.SH → 603000.XSHG；认不得的后缀原样返回（台账不认识的品种，回报会丢掉并记一条）。 */
export function refOfCode(code: string): string {
  const dot = code.lastIndexOf('.')
  return `${code.slice(0, dot)}.${SUFFIX[code.slice(dot + 1)] ?? code.slice(dot + 1)}`
}

/** 603000.XSHG → 603000.SH；不是沪深北的 ref 是 null。 */
export function codeOfRef(ref: string): string | null {
  const dot = ref.lastIndexOf('.')
  const suffix = BACK[ref.slice(dot + 1)]
  return dot > 0 && suffix ? `${ref.slice(0, dot)}.${suffix}` : null
}

export const identityOf = (account: string, env: 'sim' | 'live'): ExchangeIdentity => ({
  provider: 'qmt',
  ref: `qmt:${account}`,
  env: env === 'sim' ? 'demo' : 'live',
  name: `QMT ${account}`,
  currency: 'CNY',
})

/** 我们下的单：策略名是 katana，委托备注是网关的 clientOrderId（k 开头的字母数字，client-order-id.ts）。别的都是外部单。 */
export const isOurs = (order: Pick<BridgeOrder, 'remark' | 'strategy_name'>): boolean =>
  order.strategy_name === 'katana' && /^k[A-Za-z0-9]+$/.test(order.remark)

const STATE: Record<BridgeOrder['status'], ReportedOrder['state']> = {
  working: 'working',
  // 待撤不是终态：还在场上，等撤单的结果
  cancelling: 'working',
  partial: 'partial',
  filled: 'filled',
  canceled: 'canceled',
  rejected: 'rejected',
  // 认不得的状态不当终态：留着等下一次推送或对账，不把一张可能还在场上的单记成结束
  unknown: 'working',
}

const terminal = (state: ReportedOrder['state']) => state !== 'working' && state !== 'partial'

export function reportedOrder(order: BridgeOrder, now: number): ReportedOrder {
  const base = STATE[order.status]
  // 待撤、已报但已有成交的，台账按「部分成交」记
  const state = base === 'working' && order.traded > 0 ? 'partial' : base
  const ours = isOurs(order)
  return {
    exchangeOrderId: order.order_id,
    clientId: ours ? order.remark : null,
    instrument: refOfCode(order.code),
    side: order.side === 'sell' ? 'sell' : 'buy',
    type: 'limit',
    tif: null,
    state,
    qty: String(order.qty),
    price: order.price,
    filledQty: String(order.traded),
    avgPrice: order.traded > 0 ? order.avg_price : null,
    createdAt: order.time,
    // QMT 不给委托的最后更新时间：终态的按我们收到的时刻记结束
    updatedAt: terminal(state) ? now : order.time,
    external: !ours,
    // 外部单的备注是它的策略名（委托表按它分组）；我们的单被 QMT 废了，备注写废单理由
    ...(!ours
      ? { note: order.strategy_name }
      : state === 'rejected' && order.status_msg
        ? { note: `QMT 废单：${order.status_msg}` }
        : {}),
  }
}

const SHANGHAI = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** QMT 的成交号在一个交易日里唯一，跨日可能重复（待核对）：成交号前面加交易日，去重键就不会撞。 */
export function reportedFill(trade: BridgeTrade): ReportedFill {
  return {
    execId: `${SHANGHAI.format(trade.time).replaceAll('-', '')}-${trade.trade_id}`,
    exchangeOrderId: trade.order_id,
    clientId: /^k[A-Za-z0-9]+$/.test(trade.remark) && trade.strategy_name === 'katana' ? trade.remark : null,
    instrument: refOfCode(trade.code),
    side: trade.side === 'sell' ? 'sell' : 'buy',
    qty: String(trade.qty),
    price: trade.price,
    time: trade.time,
    // 成交回报里没有手续费（待核对：xtquant 的 XtTrade 没有这一项）：不猜，记没有
    fee: null,
    liquidity: null,
  }
}

export const reportedPosition = (position: BridgePosition): ReportedPosition => ({
  instrument: refOfCode(position.code),
  qty: String(position.volume),
  avgPrice: position.volume > 0 ? position.avg_price : null,
})

/** 资产：xtquant 的 cash 是可用金额、frozen_cash 是冻结金额、total_asset 是总资产（官方文档的字段说明，待核对）。 */
export function reportedBalances(asset: BridgeAsset): ReportedBalances {
  const cash = Number(asset.cash) + Number(asset.frozen)
  return {
    // 没有美元折算：A 股账户的权益写在 CNY 这一项里，总权益（美元）一栏留空，不拿汇率去猜
    equityUsd: null,
    items: [
      {
        ccy: 'CNY',
        equity: asset.total,
        cash: String(Number(cash.toFixed(4))),
        available: asset.cash,
        frozen: asset.frozen,
        equityUsd: '0',
      },
    ],
  }
}

export function snapshotOf(snapshot: BridgeSnapshot, now: number): VenueSnapshot {
  return {
    orders: snapshot.orders.map((order) => reportedOrder(order, now)),
    fills: snapshot.trades.map(reportedFill),
    positions: snapshot.positions.map(reportedPosition),
    balances: reportedBalances(snapshot.asset),
    hedge: false,
    at: now,
  }
}
