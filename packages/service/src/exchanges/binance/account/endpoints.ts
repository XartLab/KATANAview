// SPDX-License-Identifier: AGPL-3.0-only
// 币安账户接口的地址。「模拟」用币安的模拟交易（Demo Trading）：行情是真的、钱是假的，一把 Key 现货和合约都能用
// （测试网要两把）。https://www.binance.com/en/support/faq/how-to-test-my-functions-on-binance-spot-test-network-ab78f9a1b8824cf0a106b4229c76496d
// 模拟交易的 REST 与现货推送地址读自 npm binance 3.9.0 的 demoTrading 选项；它的合约推送地址没写，用合约测试网文档里的
// fstream.binancefuture.com（待核对：要一把模拟交易的 Key 连一次）。
import type { ExchangeEnv } from '../../account-manager.ts'

export type AccountEndpoints = {
  spot: string
  perp: string
  /** 现货的私有推送走 WebSocket API（listenKey 那一套 2026-02-20 停了）。 */
  spotWs: string
  /** 后面接 /ws/<listenKey>。 */
  perpWs: string
}

export const ACCOUNT_ENDPOINTS: Readonly<Record<ExchangeEnv, AccountEndpoints>> = {
  demo: {
    spot: 'https://demo-api.binance.com',
    perp: 'https://demo-fapi.binance.com',
    spotWs: 'wss://demo-ws-api.binance.com:443/ws-api/v3',
    perpWs: 'wss://fstream.binancefuture.com/private',
  },
  live: {
    spot: 'https://api.binance.com',
    perp: 'https://fapi.binance.com',
    spotWs: 'wss://ws-api.binance.com:443/ws-api/v3',
    perpWs: 'wss://fstream.binance.com/private',
  },
}

/** 各接口的权重：现货读自 rest-api.md；合约的读自文档镜像，openAlgoOrders、allAlgoOrders 没读到，按同类的普通委托接口算（待核对）。 */
export const WEIGHT = {
  spotAccount: 20,
  spotOpenOrders: 80,
  spotAllOrders: 20,
  spotTrades: 20,
  spotOrder: 4,
  spotPrices: 4,
  perpAccount: 5,
  perpPositions: 5,
  perpSymbolConfig: 5,
  perpAccountConfig: 5,
  perpOpenOrders: 40,
  perpAllOrders: 5,
  perpTrades: 5,
  perpIncome: 30,
} as const
