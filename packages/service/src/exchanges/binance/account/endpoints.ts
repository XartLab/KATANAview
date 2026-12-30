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
