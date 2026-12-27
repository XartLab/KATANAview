// SPDX-License-Identifier: AGPL-3.0-only
import { setTimeout as sleep } from 'node:timers/promises'
import { RestClient } from 'okx-api'
import { createLimiter, type Limiter } from '../limiter.ts'
import type { Network } from '../../network/network.ts'
import type {
  OkxCandle,
  OkxFundingHistory,
  OkxFundingNow,
  OkxInstrument,
  OkxInstType,
  OkxOpenInterest,
  OkxTicker,
  OkxTrade,
} from './types.ts'

// OKX 的 REST 只经这里出去：okx-api 只在 rest.ts 与 stream.ts 里引用（依赖规则 okx-api-behind-interface），别处都认 OkxRest。
// 只用公开行情的接口，没有密钥、签名、账户、下单（本票的底线；依赖规则 okx-no-secrets 另有检查）。
// 接口、路径与参数的出处：okx-api@3.2.6 的 rest-client.js（getInstruments / getTickers / getCandles / getHistoricCandles / getTrades /
// getHistoricTrades / getOpenInterest 各自对应 /api/v5/public/instruments、/market/tickers、/market/candles、/market/history-candles、
// /market/trades、/market/history-trades、/public/open-interest），2026-10-20 读；每页条数上限（candles 300、history-candles 100、trades 500、
// history-trades 100）与限频（见下面的 LIMITS）来自记忆，待核对官方文档。

export type OkxRest = {
  instruments(type: OkxInstType): Promise<OkxInstrument[]>
  tickers(type: OkxInstType): Promise<OkxTicker[]>
  openInterest(): Promise<OkxOpenInterest[]>
  /** after：只要开盘时间早于它的（毫秒，不含）；返回最新的在前。history 走 history-candles（更老的数据，每页更少）。 */
  candles(query: { instId: string; bar: string; after?: number; limit: number; history: boolean }): Promise<OkxCandle[]>
  /** 服务器现在几点，毫秒。 */
  serverTime(): Promise<number>
  /** 最近的成交，最新的在前。 */
  trades(query: { instId: string; limit: number }): Promise<OkxTrade[]>
  /** 资金费率历史，最新的在前；after：只要结算时间早于它的（毫秒，不含）。 */
  fundingHistory(query: { instId: string; after?: number; limit: number }): Promise<OkxFundingHistory[]>
  /** 当前这一期的资金费率与下次结算。 */
  fundingNow(instId: string): Promise<OkxFundingNow[]>
  /** 持仓量历史（rubik 统计），最新的在前，每行 [ts, oi 张数, oiCcy 基础币, oiUsd 美元]；end：只要取样时间早于它的（毫秒，不含）。 */
  openInterestHistory(query: { instId: string; period: string; end?: number; limit: number }): Promise<string[][]>
  /** 历史成交，最新的在前。by 'id'：after 是成交编号（比它早的）；by 'ts'：after 是毫秒时间（比它早的）。 */
  historyTrades(query: { instId: string; by: 'id' | 'ts'; after: string; limit: number }): Promise<OkxTrade[]>
}

export type OkxRestOptions = {
  /** 连别处（开发 / 测试里的假 OKX）；不给就是 OKX 官方（www.okx.com）。 */
  baseUrl?: string
  /** 按官方限频排队（exchanges/limiter.ts），默认开。测试里给 false。 */
  rateLimit?: boolean
  /** 单次请求超时，毫秒。 */
  timeoutMs?: number
  /** 出网代理（#1609）：连官方时 REST 经它的 agent（axios 的 httpsAgent，proxy: false 不再读环境变量，由它统一取）。 */
  network?: Network
}

// 有限频的接口：窗口内最多几次（官方 candles 40 次 / 2 秒、history-candles 20 次 / 2 秒，留了余量；
// history-trades 照 history-candles）。其余接口不排队。
const LIMITS = {
  candles: { capacity: 33, windowMs: 2000 },
  'history-candles': { capacity: 18, windowMs: 2000 },
  // 官方 20 次 / 2 秒。逐笔存档会连着几小时满速翻页（#1786），一口气放 18 次再停的话，两阵首尾被网络抖动挤进同一个 2 秒就超了
  // （2026-12-26 实测头几分钟撞了两次 50011）；换成匀着发：每 230 毫秒 2 次，任意 2 秒里约 18 次。
  'history-trades': { capacity: 2, windowMs: 230 },
  // 资金费率历史、持仓量历史都是「10 次 / 2 秒，按 IP + 品种」（OKX API 文档 Get funding rate history、Get contract open interest history，
  // 2026-11-15 读），留余量取 8；这里按整个接口排队，比按品种更保守。
  'funding-history': { capacity: 8, windowMs: 2000 },
  'oi-history': { capacity: 8, windowMs: 2000 },
}
type Limited = keyof typeof LIMITS

/** okx-api 抛出来的东西五花八门（响应体对象、字符串、Error）：统一成 Error，信息里带 OKX 的错误码。 */
export function describeFailure(error: unknown): Error {
  if (error instanceof Error) return error
  if (typeof error === 'string') return new Error(error)
  if (error && typeof error === 'object') {
    const { code, msg } = error as { code?: unknown; msg?: unknown }
    if (typeof msg === 'string') return new Error(`OKX 返回错误${typeof code === 'string' ? ` ${code}` : ''}：${msg}`)
  }
  return new Error('OKX 请求失败')
}

/** 被限频后每次等多久再重发，毫秒；都用完还不行就报错。 */
const TOO_MANY_WAITS = [500, 1000, 2000, 4000]
const isTooMany = (error: unknown) => (error as { code?: unknown } | null)?.code === '50011'

export function createOkxRest(options: OkxRestOptions = {}): OkxRest {
  const client = new RestClient(
    options.baseUrl ? { baseUrl: options.baseUrl } : {},
    // 连本机假服务时不走代理（代理到不了 127.0.0.1）；连官方时经出口的 agent，axios 自己的环境变量代理关掉（okx-api@3.2.8 的
    // BaseRestClient 把第二个参数原样当 axios 配置，2026-11-06 读）：代理一律由 network 按「设置 > 环境变量 > 直连」取，不在 axios 里再取一遍。
    {
      timeout: options.timeoutMs ?? 15_000,
      ...(options.baseUrl ? { proxy: false as const } : {}),
      ...(!options.baseUrl && options.network ? { proxy: false as const, httpsAgent: options.network.agent } : {}),
    },
  )
  const limiters = new Map<Limited, Limiter>()
  if (options.rateLimit !== false)
    for (const [key, limit] of Object.entries(LIMITS)) limiters.set(key as Limited, createLimiter(limit))

  /**
   * 有限频的接口先在它的限频器里排队，再发出去。额度按 IP 算，同一个出口上别的程序也在用时照样会被挡：
   * 那一次等一等重发，不让调用方把已经取到的整批丢掉（2026-12-26 实测补逐笔因此只剩二十分之一的速度）。
   */
  const paced = async <T>(key: Limited | null, run: () => Promise<T>): Promise<T> => {
    const limiter = key === null ? undefined : limiters.get(key)
    for (let tries = 0; ; tries++) {
      if (limiter) await limiter.acquire(1)
      try {
        return await run()
      } catch (error) {
        if (!limiter || !isTooMany(error) || tries >= TOO_MANY_WAITS.length) throw describeFailure(error)
        await sleep(TOO_MANY_WAITS[tries])
      }
    }
  }

  return {
    instruments: (type) => paced(null, () => client.getInstruments({ instType: type })) as Promise<OkxInstrument[]>,
    tickers: (type) => paced(null, () => client.getTickers({ instType: type })) as Promise<OkxTicker[]>,
    openInterest: () => paced(null, () => client.getOpenInterest({ instType: 'SWAP' })) as Promise<OkxOpenInterest[]>,
    candles: ({ instId, bar, after, limit, history }) =>
      paced(history ? 'history-candles' : 'candles', () =>
        history
          ? client.getHistoricCandles({
              instId,
              bar,
              ...(after === undefined ? {} : { after: String(after) }),
              limit: String(limit),
            })
          : client.getCandles({
              instId,
              bar,
              ...(after === undefined ? {} : { after: String(after) }),
              limit: String(limit),
            }),
      ) as Promise<OkxCandle[]>,
    fundingHistory: ({ instId, after, limit }) =>
      paced('funding-history', () =>
        client.getFundingRateHistory({
          instId,
          ...(after === undefined ? {} : { after: String(after) }),
          limit: String(limit),
        }),
      ) as Promise<OkxFundingHistory[]>,
    fundingNow: (instId) => paced(null, () => client.getFundingRate({ instId })) as unknown as Promise<OkxFundingNow[]>,
    openInterestHistory: ({ instId, period, end, limit }) =>
      paced('oi-history', () =>
        client.getOpenInterestHistory({
          instId,
          period,
          ...(end === undefined ? {} : { end: String(end) }),
          limit: String(limit),
        }),
      ) as Promise<string[][]>,
    serverTime: async () => Number((await paced(null, () => client.getSystemTime({})))[0]?.ts),
    trades: ({ instId, limit }) => paced(null, () => client.getTrades({ instId, limit })) as Promise<OkxTrade[]>,
    historyTrades: ({ instId, by, after, limit }) =>
      paced('history-trades', () =>
        client.getHistoricTrades({ instId, type: by === 'id' ? '1' : '2', after, limit: String(limit) }),
      ) as Promise<OkxTrade[]>,
  }
}
