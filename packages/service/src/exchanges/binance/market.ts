// SPDX-License-Identifier: AGPL-3.0-only
// 一个产品（现货，或 U 本位永续）在币安的连接：一个 REST 客户端（自己的限频器，限制按 IP 与基址算）和它的 WebSocket 连接。
// 现货所有流在一条连接里；U 本位按路径分流（/market：K 线、逐笔、标记价、精简行情、强平；/public：盘口、买一卖一），所以是两条。连接用到才建，没人订就不连。

import type { BackoffOptions } from '../backoff.ts'
import type { Network } from '../../network/network.ts'
import { BINANCE_ENDPOINTS, type BinanceEndpoints } from './endpoints.ts'
import { createRestClient, type RestClient } from './rest.ts'
import { createStreamHub, type StreamHub } from './stream-hub.ts'
import type { BinanceProduct } from './symbols.ts'

export type StreamKind = 'market' | 'public'

export type Market = {
  product: BinanceProduct
  rest: RestClient
  /** 要订的流在哪条连接上（现货只有一条）。 */
  stream(kind: StreamKind): StreamHub
}

export type BinanceTuning = {
  backoff: BackoffOptions
  /** 超过多久没收到任何东西就断开重连（现货）。 */
  idleMs: number
  /** 同上，U 本位永续；不给就用 idleMs。U 本位的心跳比现货稀得多，见 BINANCE_TUNING 的注释。 */
  perpIdleMs?: number
  /** 连上以后撑多久才算稳定、退避归零。 */
  stableMs: number
  /** 在线改订阅的间隔。 */
  syncMs?: number
  /** REST 单次请求的超时。 */
  timeoutMs?: number
  /** 429 没带 Retry-After 时暂停多久。 */
  defaultPauseMs?: number
  /** 重试内部请求（快照、补历史）时每次多等多久（乘以第几次）。 */
  retryMs: number
}

/**
 * 默认取值与理由：
 * - 重连退避 1 秒起、每次翻倍、最长 30 秒，抖动一半：币安限制每个 IP 每 5 分钟 300 次连接（web-socket-streams.md），
 *   最坏每 30 秒一次远低于限制；正常的 24 小时断线 1 秒内就回来。
 * - 现货 45 秒没有任何帧就断开：现货每 20 秒发一个 ping，错过两个就是死了（它自己 1 分钟没收到 pong 才断，我们早一步）。
 *   出处：binance-spot-api-docs 的 web-socket-streams.md，2026-10-21 读自 raw.githubusercontent.com。
 * - U 本位 7 分钟没有任何帧才断开：U 本位行情连接说明写的是服务端每 3 分钟发一次 ping，10 分钟没收到 pong 才断
 *   （https://developers.binance.com/zh-CN/docs/products/derivatives-trading-usds-futures/websocket-market-streams/Connect ）。
 *   低活跃合约的流上几乎没有数据帧，只剩 ping，45 秒的阈值会把健康连接反复误判成死连接。7 分钟 = 错过一个 ping 还有余量，
 *   且早于服务端的 10 分钟。待核对：本机读不到该页面（2026-10-21 代理 403），3 分钟 / 10 分钟的数字来自 PR 评审意见与记忆。
 * - 连上撑过 30 秒才算稳定：连上就被踢的循环里不会一直用最短间隔。
 */
export const BINANCE_TUNING: BinanceTuning = {
  backoff: { baseMs: 1000, maxMs: 30_000 },
  idleMs: 45_000,
  perpIdleMs: 420_000,
  stableMs: 30_000,
  retryMs: 1000,
}

export type MarketOptions = {
  endpoints?: BinanceEndpoints
  tuning?: BinanceTuning
  fetch?: typeof fetch
  /** 实时连接断了又重连上：断开期间的历史要回补（仓库的回补，决策记录 0045）。 */
  onReconnect?: () => void
  log?: (message: string, error?: unknown) => void
  /** 出网代理（#1609）：REST 与 WebSocket 都经它；给了 fetch（测试）时 REST 用给的。 */
  network?: Network
}

export function createMarket(product: BinanceProduct, options: MarketOptions = {}): Market {
  const endpoints = options.endpoints ?? BINANCE_ENDPOINTS
  const tuning = options.tuning ?? BINANCE_TUNING
  const hub = (base: string): StreamHub =>
    createStreamHub({
      base,
      backoff: tuning.backoff,
      idleMs: product === 'perp' ? (tuning.perpIdleMs ?? tuning.idleMs) : tuning.idleMs,
      stableMs: tuning.stableMs,
      syncMs: tuning.syncMs,
      onReconnected: options.onReconnect,
      network: options.network,
      log: (message) => options.log?.(`币安${product === 'spot' ? '现货' : '永续'}：${message}`),
    })
  const hubs = new Map<string, StreamHub>()
  const hubAt = (base: string) => {
    let found = hubs.get(base)
    if (!found) hubs.set(base, (found = hub(base)))
    return found
  }
  const rest = createRestClient({
    product,
    base: product === 'spot' ? endpoints.spot.rest : endpoints.perp.rest,
    fetch: options.fetch ?? options.network?.fetch,
    timeoutMs: tuning.timeoutMs,
    defaultPauseMs: tuning.defaultPauseMs,
  })
  return {
    product,
    rest,
    stream: (kind) =>
      hubAt(
        product === 'spot' ? endpoints.spot.ws : kind === 'market' ? endpoints.perp.wsMarket : endpoints.perp.wsPublic,
      ),
  }
}
