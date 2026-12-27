// SPDX-License-Identifier: AGPL-3.0-only
// 币安的地址、路径、权重、周期对照。只读公开行情，不碰任何账户、下单、带签名的接口（代码里没有 Key，也没有签名）。
//
// 出处（2026-10-17 读取）：
// - 现货 REST：binance/binance-spot-api-docs 的 rest-api.md（基址、exchangeInfo、depth、aggTrades、klines、ticker/24hr 的参数与权重、
//   限频与 429 / 418）、filters.md（PRICE_FILTER、LOT_SIZE）。
// - 现货 WebSocket：同仓库的 web-socket-streams.md（组合流地址、SUBSCRIBE 与 UNSUBSCRIBE、kline / aggTrade / depth / miniTicker 的消息、
//   每秒最多 5 条上行消息、一条连接最多 1024 个流、24 小时断线、serverShutdown、本地订单簿的对齐步骤）。
// - U 本位 REST 与 WebSocket：developers.binance.com 的 USDⓈ-M Futures 文档
//   （general-info；websocket-market-streams/Important-WebSocket-Change-Notice；ws-streams/market 与 ws-streams/public；
//   How-to-manage-a-local-order-book-correctly）。
//   WebSocket 现在按路径分流：kline、aggTrade、markPrice、miniTicker、forceOrder 走 /market（forceOrder 为 2026-10-25 读文档，#369），depth、bookTicker 走 /public，老的 /ws 与 /stream
//   在 2026-04-23 之后停用（change notice 原文）；主会话 2026-10-17 在真接口上也量到了：老地址上 kline 等一条消息都收不到。
// - U 本位 REST 各接口的权重：这次没读到文档页（页面是动态渲染的），下面写的是已知值，标了「待核对」；
//   即使低估也不会超限：限频器会按每个响应的 X-MBX-USED-WEIGHT-1M 头校正（rest.ts）。

import type { BinanceProduct } from './symbols.ts'

export type BinanceEndpoints = {
  spot: { rest: string; ws: string }
  perp: { rest: string; wsMarket: string; wsPublic: string }
}

/** 默认地址。REST 用 api.binance.com 与 fapi.binance.com，WebSocket 用 stream.binance.com:9443 与 fstream.binance.com，都是真接口上验过的。 */
export const BINANCE_ENDPOINTS: BinanceEndpoints = {
  spot: { rest: 'https://api.binance.com', ws: 'wss://stream.binance.com:9443' },
  perp: {
    rest: 'https://fapi.binance.com',
    wsMarket: 'wss://fstream.binance.com/market',
    wsPublic: 'wss://fstream.binance.com/public',
  },
}

export type RestPaths = {
  exchangeInfo: string
  depth: string
  klines: string
  aggTrades: string
  ticker24hr: string
  openInterest: string | null
  premiumIndex: string | null
  fundingRate: string | null
  openInterestHist: string | null
}

/** U 本位的服务器时间，权重 1。 */
export const SERVER_TIME_PATH = '/fapi/v1/time'

export const REST_PATHS: Record<BinanceProduct, RestPaths> = {
  spot: {
    exchangeInfo: '/api/v3/exchangeInfo',
    depth: '/api/v3/depth',
    klines: '/api/v3/klines',
    aggTrades: '/api/v3/aggTrades',
    ticker24hr: '/api/v3/ticker/24hr',
    openInterest: null,
    premiumIndex: null,
    fundingRate: null,
    openInterestHist: null,
  },
  perp: {
    exchangeInfo: '/fapi/v1/exchangeInfo',
    depth: '/fapi/v1/depth',
    klines: '/fapi/v1/klines',
    aggTrades: '/fapi/v1/aggTrades',
    ticker24hr: '/fapi/v1/ticker/24hr',
    openInterest: '/fapi/v1/openInterest',
    premiumIndex: '/fapi/v1/premiumIndex',
    fundingRate: '/fapi/v1/fundingRate',
    openInterestHist: '/futures/data/openInterestHist',
  },
}

/** 单次请求的最大条数（klines、aggTrades 都是 1000）。 */
export const PAGE_MAX = 1000

/** 订单簿快照取多少档：1000（现货权重 50、U 本位 20）。5000 档现货权重 250，一次断线重取就是一大笔，DOM 用不到那么深。 */
export const DEPTH_SNAPSHOT_LIMIT = 1000

/** 一条请求花多少权重。现货的值读自 rest-api.md；U 本位的见文件头「待核对」。 */
export const weights = {
  exchangeInfo: (product: BinanceProduct) => (product === 'spot' ? 20 : 1),
  /** 现货 klines 固定 2；U 本位按 limit 分档：<100 为 1、<500 为 2、≤1000 为 5（待核对）。 */
  klines: (product: BinanceProduct, limit: number) =>
    product === 'spot' ? 2 : limit < 100 ? 1 : limit < 500 ? 2 : limit <= 1000 ? 5 : 10,
  aggTrades: (product: BinanceProduct) => (product === 'spot' ? 4 : 20),
  /** 现货：1–100 档 5、101–500 档 25、501–1000 档 50、1001–5000 档 250；U 本位：≤50 档 2、100 档 5、500 档 10、1000 档 20（待核对）。 */
  depth: (product: BinanceProduct, limit: number) => {
    if (product === 'spot') return limit <= 100 ? 5 : limit <= 500 ? 25 : limit <= 1000 ? 50 : 250
    return limit <= 50 ? 2 : limit <= 100 ? 5 : limit <= 500 ? 10 : 20
  },
  /** 全部品种一次：现货 80，U 本位 40（待核对）。 */
  ticker24hrAll: (product: BinanceProduct) => (product === 'spot' ? 80 : 40),
  openInterest: 1,
  /**
   * U 本位 GET /fapi/v1/fundingRate：与 /fapi/v1/fundingInfo 共用「500 次 / 5 分钟 / IP」的独立限制（2026-11-15 读 developers.binance.com 的
   * USDⓈ-M Futures 市场数据页）；该页没写它占几点 IP 权重（待核对），这里先记 1，真正的限制由 derivatives.ts 里单独的限频器管（400 次 / 5 分钟）。
   * 不再按 20 记进共用的权重池：那会让突发取数把 K 线请求挤到排队（评审 #2007）。
   */
  fundingRate: 1,
  /** premiumIndex 带 symbol：1（同页，2026-11-15 读）。 */
  premiumIndex: 1,
  /**
   * GET /futures/data/openInterestHist：IP 权重 0，单独限「1000 次 / 5 分钟 / IP」（同页，2026-11-15 读），所以不占共用的权重池；
   * 限制由 derivatives.ts 里单独的限频器管（800 次 / 5 分钟）。
   */
  openInterestHist: 0,
  /** U 本位 premiumIndex 不带 symbol（全部品种）：10（待核对，同上）。 */
  premiumIndexAll: 10,
} as const

/** 没读到 exchangeInfo 的 rateLimits 之前先按这个：每分钟的权重上限（现货 6000、U 本位 2400，2026-10-17 在真接口上量到的）。 */
export const DEFAULT_WEIGHT_LIMIT: Record<BinanceProduct, number> = { spot: 6000, perp: 2400 }
/** 只用上限的这个比例，留余量给同一个 IP 上别的程序和我们估错的权重。 */
export const WEIGHT_HEADROOM = 0.8

/** 周期 id（市场包 frames.ts 的写法）→ 币安的 interval。永续没有 1s。 */
const SPOT_INTERVALS: Readonly<Record<string, string>> = {
  S1: '1s',
  M1: '1m',
  M3: '3m',
  M5: '5m',
  M15: '15m',
  M30: '30m',
  H1: '1h',
  H2: '2h',
  H4: '4h',
  H6: '6h',
  H8: '8h',
  H12: '12h',
  D: '1d',
  D3: '3d',
  W: '1w',
  MN: '1M',
}
const { S1: _seconds, ...PERP_INTERVALS } = SPOT_INTERVALS

/** 币安原生给的周期（别的周期由 withResample 从这些合出来）。 */
export const nativeIntervals = (product: BinanceProduct): readonly string[] =>
  Object.keys(product === 'spot' ? SPOT_INTERVALS : PERP_INTERVALS)

export const binanceInterval = (product: BinanceProduct, frame: string): string | null =>
  (product === 'spot' ? SPOT_INTERVALS : PERP_INTERVALS)[frame] ?? null
