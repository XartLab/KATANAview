// SPDX-License-Identifier: AGPL-3.0-only
// 从 design/account-board/use-account-data.ts 移入（2026-12-22）。实盘和交易所模拟盘只认场所快照，
// 独立模拟账本才读宿主的保证金快照。这里没有发委托、撤单或改杠杆的入口。
import type { Order, Position } from '@katana-ui/react/blocks'
import type { AccountMarginView } from '@katanaview/market/wire/trading'
import {
  bookLeaves,
  dec,
  type Dec,
  lastPriceOf,
  type BitSnapshot,
  type BitOrder,
  type Account,
  type AccountSummary,
  type BookInput,
  type Trade,
  exitLegOf,
} from '@katanaview/ledger'
import { modeName, type CloseLeg } from '../ledger-tables/position-book'
import { feeItemsText, feeText, feeTotalText, instrumentCode } from '../ledger-tables/ledger-view'
import { cashStripValues } from '../ledger-tables/account-strip'
import { marginAccountId, positionRisk, type PositionRisk } from '../ledger-tables/position-risk'
import type { EngineMarks } from './engine-pnl'

export function selectedAccount(accounts: readonly Account[], selectedId: unknown, trading?: Account | null) {
  if (selectedId) return accounts.find((item) => item.id === selectedId)
  // 未手选过查看账户时，优先看下单面板正在用的非实盘账户。实盘仍需要明确选择。
  if (trading && trading.source !== 'live') return trading
  return accounts.find((item) => item.source !== 'live')
}

// KatanaUI 0.8.0 的价格、浮盈和权益必填数字，缺值到组件边界才用 NaN，格式化为「—」。
// 不让 Number(null) 变出 0，也不显示缺项的合计或风险等级。
const numberOrMissing = (value: string | null | undefined) => (value == null ? Number.NaN : Number(value))
const nullable = (value: string | null | undefined) => (value == null ? null : Number(value))

export type AccountPosition = Position & {
  instrument: string
  closeLeg?: CloseLeg
  risk: PositionRisk
  stoppedAt?: number | null
}

export function accountDetails(
  input: BookInput,
  account: Account,
  summary: AccountSummary | undefined,
  snapshot: AccountMarginView | null = null,
  engine: EngineMarks | null = null,
) {
  const bit = account.venue?.bit
  if (bit) {
    // BIT 独立的只读快照没有通用台账的成本、保证金和盈亏，不用空台账的 0 填补。
    const positions: AccountPosition[] = bit.positions.map((p) => ({
      id: encodeURIComponent(p.symbol),
      instrument: p.symbol,
      symbol: instrumentCode(p.symbol),
      side: dec(p.qty).isNegative() ? 'short' : 'long',
      quantity: Math.abs(Number(p.qty)),
      entryPrice: numberOrMissing(p.avgPrice),
      markPrice: numberOrMissing(lastPriceOf(input.prices, input.ownQuote, account.id, p.symbol)),
      liquidationPrice: null,
      unrealizedPnl: Number.NaN,
      margin: null,
      leverage: null,
      pricePrecision: input.pricePlaces?.(p.symbol) ?? undefined,
      risk: positionRisk({
        account,
        instrument: p.symbol,
        kind: undefined,
        leg: 'net',
        qty: p.qty,
        pricePlaces: null,
      }),
    }))
    return {
      positions,
      orders: [],
      estimated: false,
      cashEquity: null,
      marginFunds: null,
      equity: {
        equity: numberOrMissing(bit.equityUsd),
        available: numberOrMissing(bit.available),
        usedMargin: Number.NaN,
        unrealizedPnl: Number.NaN,
        currency: account.currency,
      },
    }
  }
  const active = input.liveOrders.filter((o) => o.accountId === account.id).sort((a, b) => b.createdAt - a.createdAt)
  const mine = {
    ...input,
    accounts: [account],
    positions: input.positions.filter((p) => p.accountId === account.id),
    liveOrders: active,
  }
  const held = bookLeaves(mine)
    .filter((p) => p.held)
    .map((p) => (engine ? { ...p, openPnl: engine.pnl(p.instrument) } : p))
  const venue = account.venue?.balances?.items.find((item) => item.ccy === account.currency)
  const margin =
    snapshot?.fundsKnown &&
    snapshot.accountId === marginAccountId(account, summary) &&
    snapshot.currency === account.currency
      ? snapshot
      : null
  const usedMargin =
    margin && margin.crossMargin !== null && margin.isolatedMargin !== null && margin.reserved !== null
      ? dec(margin.crossMargin).plus(margin.isolatedMargin).plus(margin.reserved).toNumber()
      : Number.NaN
  // 有账户摘要不等于已收到场所快照。还没有仓位记录时，不能把缺报当作零浮盈。
  const external = account.venue || account.external || account.source === 'live'
  const uncertain = account.venue?.hedge || account.venue?.mismatch.length
  // 引擎账户的合计只取引擎报的，不把各行加起来
  const engineTotal = engine?.total(account.currency)
  const summed =
    uncertain ||
    (!held.length && (external ? !venue : !summary)) ||
    held.some((p) => p.openPnl === null || p.currency !== account.currency)
      ? Number.NaN
      : held.reduce((sum, p) => sum.plus(p.openPnl!), dec('0')).toNumber()
  // 有快照的整组（权益、浮盈亏、可用、占用率）照快照：台账先变时整组留着上一份
  const pnl = engine ? numberOrMissing(engineTotal) : margin ? numberOrMissing(margin.unrealized) : summed
  const positions: AccountPosition[] = held.map((p) => {
    const risk = positionRisk({
      account,
      instrument: p.instrument,
      kind: input.specs.get(p.instrument)?.kind,
      leg: p.leg,
      mode: p.mode,
      qty: p.qty,
      pricePlaces: p.pricePlaces,
      // 记过资金、还没读到的是 undefined（写「读取中」），没记过资金的是 null
      margin: margin ?? (marginAccountId(account, summary) === null ? null : undefined),
    })
    return {
      // 叶行 ID 含分隔符 NUL，传入 data-row 前编码。联动只使用台账原始品种 ID。
      id: encodeURIComponent(p.id),
      closeLeg: {
        accountId: p.account.id,
        instrument: p.instrument,
        leg: p.leg,
        ...(p.mode ? { mode: p.mode } : {}),
        qty: p.qty,
      },
      instrument: p.instrument,
      symbol: p.mode ? `${instrumentCode(p.instrument)} ${modeName(p.mode)}` : instrumentCode(p.instrument),
      side: dec(p.qty).isPositive() ? 'long' : 'short',
      quantity: Math.abs(Number(p.qty)),
      entryPrice: numberOrMissing(p.avgPrice),
      markPrice: numberOrMissing(p.mark),
      liquidationPrice: nullable(risk.liquidationPrice),
      unrealizedPnl: numberOrMissing(p.openPnl),
      margin: nullable(risk.margin),
      leverage: nullable(risk.leverage),
      pricePrecision: p.pricePlaces ?? undefined,
      risk,
      stoppedAt: p.stoppedAt,
    }
  })
  const orders: (Order & { instrument: string; slice: boolean })[] = active.map((o) => {
    const exit = exitLegOf(o)?.leg
    // 仓位的止盈止损单写自己的名字（account-labels.ts 的 type 有这两项）。带委托价的止损限价单照旧写「条件」，要同时看两个价。
    const named = exit && (o.price === null) !== (o.stopPrice === null) ? exit : null
    return {
      id: o.id,
      slice: !!o.slice,
      instrument: o.instrument,
      symbol: instrumentCode(o.instrument),
      side: o.side,
      type: named ? (named as Order['type']) : o.type === 'stop' || o.type === 'stop_limit' ? 'conditional' : o.type,
      price: nullable(named ? (o.price ?? o.stopPrice) : o.price),
      triggerPrice: nullable(o.stopPrice),
      quantity: Number(o.qty),
      filled: Number(o.filledQty),
      status: o.state === 'partial' ? 'partial' : o.stopPrice !== null ? 'pending' : 'open',
      time: o.createdAt,
      pricePrecision: input.pricePlaces?.(o.instrument) ?? undefined,
    }
  })
  // A 股模拟盘是现金账户（#3044，P12 的盘中估算）：换成现金账户的几项，跟账户条同一份
  const cash = account.source === 'paper' && account.paper?.market === 'ashare' && summary ? cashView() : null
  function cashView() {
    const values = cashStripValues(margin)
    const number = (value: Dec | null) => value?.toNumber() ?? Number.NaN
    return {
      equity: number(values.equity),
      cash: number(values.cash),
      marketValue: number(values.marketValue),
      available: number(values.available),
      unrealizedPnl: pnl,
      currency: account.currency,
    }
  }
  return {
    orders,
    positions,
    // 现金账户（A 股模拟盘）没有保证金：不标「保证金估算」，权益读数换成现金账户的几项（cashEquity）
    estimated: margin !== null && cash === null,
    cashEquity: cash,
    /** 行情断开：账户里的价停在哪一刻。 */
    priceStoppedAt: margin?.priceStoppedAt ?? null,
    /** 花在现货上的钱不能当保证金：能当保证金的跟权益不是同一个数时单独写出来（照 OKX 合约模式）。没有现货是 null。 */
    marginFunds: cash === null && margin && margin.marginFunds !== margin.balance ? margin.marginFunds : null,
    equity: {
      equity: cash ? cash.equity : numberOrMissing(venue?.equity ?? margin?.equity),
      available: cash ? cash.available : numberOrMissing(venue?.available ?? margin?.available),
      usedMargin,
      unrealizedPnl: pnl,
      // 占用率按合约可抵押权益算，服务给；没有快照的账户由权益块按占用 ÷ 权益算
      ...(margin && cash === null ? { marginRatio: margin.usage === null ? null : Number(margin.usage) * 100 } : {}),
      currency: account.currency,
    },
    /** 已经到强平线：权益块的档位写这个，不写「安全」。 */
    reached: margin?.reached === true,
  }
}

export function bitOrders(orders: readonly BitOrder[], history: boolean) {
  const time = (row: BitOrder) => row.createdAt ?? row.updatedAt ?? -Infinity
  return orders
    .filter((o) => history || o.state === 'working' || o.state === 'partial' || o.state === 'pending')
    .sort((a, b) => time(b) - time(a))
    .map((o) => ({ ...o, instrument: o.symbol, symbol: instrumentCode(o.symbol) }))
}

export function accountFills(trades: readonly Trade[], accountId: string, bit?: BitSnapshot) {
  if (bit)
    return [...(bit.fills ?? [])]
      .sort((a, b) => b.time - a.time)
      .map((f) => ({
        id: f.id,
        instrument: f.symbol,
        time: f.time,
        symbol: instrumentCode(f.symbol),
        side: f.side,
        price: f.price,
        quantity: f.qty,
        fees: f.fee ?? '—',
        feeItems: undefined as string | undefined,
        pricing: null as Trade['pricing'],
        trade: null as Trade | null,
      }))
  return trades
    .filter((trade) => trade.accountId === accountId && trade.kind === 'fill')
    .reverse()
    .map((trade) => ({
      id: trade.id,
      instrument: trade.instrument,
      time: trade.time,
      symbol: instrumentCode(trade.instrument),
      side: trade.side,
      price: trade.price,
      quantity: trade.qty,
      // 模拟盘的费用按不舍入的值记（#1108），表里合计到分，逐项写在悬停里（#3044）；别的来源照原样逐笔写
      fees: trade.pricing ? feeTotalText(trade.fees) : feeText(trade.fees),
      feeItems: trade.fees.length > 0 ? feeItemsText(trade.fees) : undefined,
      pricing: trade.pricing ?? null,
      trade,
    }))
}

/** 账户「成交」页的一行：委托行（count 笔成交合成一行）或展开后的逐笔（level 2）。 */
export type MergedFill = ReturnType<typeof accountFills>[number] & {
  level: 1 | 2
  /** 这一行背后有几笔成交。 */
  count: number
  expanded: boolean
}

/**
 * 按委托合并：同一张委托的成交（一张市价单被撮合拆成几十笔）是一行，数量相加、价格按数量加权、手续费相加；点开才看逐笔。
 * 没有委托号的、交易所快照里的（没有成交原件）各算一行。组按最新一笔成交的先后排（新的在前），组内逐笔按先后。
 */
export function mergeFills(
  fills: readonly ReturnType<typeof accountFills>[number][],
): { head: MergedFill; children: MergedFill[] }[] {
  const groups = new Map<string, (typeof fills)[number][]>()
  for (const fill of fills) {
    const key = fill.trade?.orderId ? `o:${fill.trade.accountId}:${fill.trade.orderId}` : `t:${fill.id}`
    const list = groups.get(key)
    if (list) list.push(fill)
    else groups.set(key, [fill])
  }
  return [...groups].map(([key, list]) => {
    const ordered = [...list].sort((a, b) => a.time - b.time)
    const one = (fill: (typeof fills)[number], level: 1 | 2): MergedFill => ({
      ...fill,
      level,
      count: 1,
      expanded: false,
    })
    if (ordered.length === 1) return { head: one(ordered[0]!, 1), children: [] }
    const qty = ordered.reduce((acc, fill) => acc.plus(dec(fill.quantity)), dec('0'))
    const value = ordered.reduce((acc, fill) => acc.plus(dec(fill.quantity).times(dec(fill.price))), dec('0'))
    const first = ordered[0]!
    const fees = ordered.flatMap((fill) => fill.trade?.fees ?? [])
    return {
      head: {
        ...first,
        id: key,
        price: qty.isZero() ? first.price : value.div(qty).toFixed(),
        quantity: qty.toFixed(),
        fees: feeTotalText(fees),
        feeItems: fees.length > 0 ? feeItemsText(fees) : undefined,
        pricing: null,
        trade: null,
        time: ordered.at(-1)!.time,
        level: 1,
        count: ordered.length,
        expanded: false,
      },
      children: ordered.map((fill) => one(fill, 2)),
    }
  })
}

/** 合并后的行数（「成交」页签上的数字）：笔数按委托，不按碎成交。 */
export const mergedFillCount = (fills: readonly ReturnType<typeof accountFills>[number][]): number =>
  mergeFills(fills).length
