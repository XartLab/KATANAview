// SPDX-License-Identifier: AGPL-3.0-only
import type { Order, QuoteContext, TradeContext } from 'longbridge'
import { loadBitSdk } from './quotes.ts'
import type { BitOrder, BitSnapshot } from './ledger.ts'

// BIT 证券 OpenAPI 入门与行情约定（2026-12-22） https://securities.bit.com/docs/getting-started
// SDK 的默认地址属于其他券商，不能使用。三个地址由服务固定，不接受从连接表单覆盖。
const endpoints = {
  httpUrl: 'https://openapi-stocks.bit.com',
  quoteWsUrl: 'wss://openapi-stocks-quote.bit.com/v2',
  tradeWsUrl: 'wss://openapi-stocks-trade.bit.com/v2',
  enablePrintQuotePackages: false,
}

export type BitSession = { read(): Promise<BitSnapshot>; quote?: QuoteContext }

export async function openSecurities(record: {
  apiKey: string
  apiSecret: string
  passphrase: string
}): Promise<BitSession> {
  const { Config, QuoteContext, TradeContext } = await import('longbridge')
  await loadBitSdk() // 行情换算要用 SDK 的枚举表
  const config = Config.fromApikey(record.apiKey, record.apiSecret, record.passphrase, endpoints)
  const trade = TradeContext.new(config)
  const quote = QuoteContext.new(config)
  return { read: () => readSecurities(trade), quote }
}

type AccountQueries = Pick<TradeContext, 'accountBalance' | 'stockPositions' | 'todayOrders' | 'todayExecutions'>

export async function readSecurities(trade: AccountQueries): Promise<BitSnapshot> {
  // 原生模块在运行时导出枚举表，声明却是环境 const enum。按 SDK 的键读表，不硬编码状态码。
  const {
    OrderSide,
    OrderStatus,
    OrderType,
  }: {
    [K in 'OrderSide' | 'OrderStatus' | 'OrderType']: Record<keyof (typeof import('longbridge'))[K], number>
  } = await import('longbridge')
  const [balances, holdings, orders, executions] = await Promise.all([
    trade.accountBalance('USD'),
    trade.stockPositions(),
    trade.todayOrders(),
    trade.todayExecutions(),
  ])
  const balance = balances.find((row) => row.currency === 'USD')
  if (!balance) throw new Error('BIT USD balance unavailable')
  const side = (value: Order['side']) => {
    if (value === OrderSide.Buy) return 'buy' as const
    if (value === OrderSide.Sell) return 'sell' as const
    throw new Error('Unknown BIT order side')
  }
  const state = (value: Order['status']): BitOrder['state'] => {
    switch (value) {
      case OrderStatus.Filled:
        return 'filled'
      case OrderStatus.New:
      case OrderStatus.Replaced:
        return 'working'
      case OrderStatus.PartialFilled:
        return 'partial'
      case OrderStatus.Canceled:
      case OrderStatus.PartialWithdrawal:
        return 'canceled'
      case OrderStatus.Rejected:
        return 'rejected'
      case OrderStatus.Expired:
        return 'expired'
      case OrderStatus.Unknown:
        return 'unknown'
      default:
        return 'pending'
    }
  }
  const us = (row: { symbol: string }) => row.symbol.endsWith('.US')
  return {
    at: Date.now(),
    cash: balance.totalCash.toString(),
    available: balance.cashInfos.find((row) => row.currency === 'USD')?.availableCash.toString() ?? null,
    equityUsd: balance.netAssets.toString(),
    positions: holdings.channels
      .flatMap((channel) => channel.positions)
      .filter(us)
      .map((row) => ({
        symbol: row.symbol,
        qty: row.quantity.toString(),
        available: row.availableQuantity.toString(),
        avgPrice: row.costPrice?.toString() ?? null,
      })),
    orders: orders.filter(us).map((row) => ({
      id: row.orderId,
      symbol: row.symbol,
      side: side(row.side),
      state: state(row.status),
      type: row.orderType === OrderType.LO ? 'limit' : row.orderType === OrderType.MO ? 'market' : null,
      qty: row.quantity.toString(),
      price: row.price?.toString() ?? null,
      filledQty: row.executedQuantity.toString(),
      avgPrice: row.executedPrice?.toString() ?? null,
      createdAt: row.submittedAt.getTime(),
      updatedAt: row.updatedAt?.getTime() ?? null,
    })),
    fills: executions.filter(us).map((row) => ({
      id: row.tradeId,
      orderId: row.orderId,
      symbol: row.symbol,
      side: side(row.side),
      qty: row.quantity.toString(),
      price: row.price.toString(),
      time: row.tradeDoneAt.getTime(),
    })),
  }
}
