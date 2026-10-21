// SPDX-License-Identifier: AGPL-3.0-only
import { RestClient } from 'okx-api'
import type { OkxCandle, OkxInstrument, OkxInstType, OkxOpenInterest, OkxTicker, OkxTrade } from './types.ts'

// OKX 的 REST 只经这里出去：okx-api 只在 rest.ts 与 stream.ts 里引用（依赖规则 okx-api-behind-interface），别处都认 OkxRest。
// 只用公开行情的接口，没有密钥、签名、账户、下单（本票的底线；依赖规则 okx-no-secrets 另有检查）。
// 接口、路径与参数的出处：okx-api@3.2.6 的 rest-client.js（getInstruments / getTickers / getCandles / getHistoricCandles / getTrades /
// getHistoricTrades / getOpenInterest 各自对应 /api/v5/public/instruments、/market/tickers、/market/candles、/market/history-candles、
// /market/trades、/market/history-trades、/public/open-interest），2026-10-20 读；每页条数上限（candles 300、history-candles 100、trades 500、
// history-trades 100）与限频（candles 40 次 / 2 秒、history-candles 20 次 / 2 秒）来自记忆，待核对官方文档。

export type OkxRest = {
  instruments(type: OkxInstType): Promise<OkxInstrument[]>
  tickers(type: OkxInstType): Promise<OkxTicker[]>
  openInterest(): Promise<OkxOpenInterest[]>
  /** after：只要开盘时间早于它的（毫秒，不含）；返回最新的在前。history 走 history-candles（更老的数据，每页更少）。 */
  candles(query: { instId: string; bar: string; after?: number; limit: number; history: boolean }): Promise<OkxCandle[]>
  /** 最近的成交，最新的在前。 */
  trades(query: { instId: string; limit: number }): Promise<OkxTrade[]>
  /** 历史成交，最新的在前。by 'id'：after 是成交编号（比它早的）；by 'ts'：after 是毫秒时间（比它早的）。 */
  historyTrades(query: { instId: string; by: 'id' | 'ts'; after: string; limit: number }): Promise<OkxTrade[]>
}

export type OkxRestOptions = {
  /** 连别处（开发 / 测试里的假 OKX）；不给就是 OKX 官方（www.okx.com）。 */
  baseUrl?: string
  /** 同一个接口两次请求之间至少隔多少毫秒（限频的粗略保护），默认按官方限频留余量。测试里给 0。 */
  minGapMs?: { candles?: number; historyCandles?: number; other?: number }
  /** 单次请求超时，毫秒。 */
  timeoutMs?: number
}

const DEFAULT_GAP = { candles: 60, historyCandles: 110, other: 0 }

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

export function createOkxRest(options: OkxRestOptions = {}): OkxRest {
  const client = new RestClient(
    options.baseUrl ? { baseUrl: options.baseUrl } : {},
    // 连本机假服务时不走环境里的代理（代理到不了 127.0.0.1）；连官方时照环境（用户在代理后面也能用）。
    { timeout: options.timeoutMs ?? 15_000, ...(options.baseUrl ? { proxy: false as const } : {}) },
  )
  const gap = { ...DEFAULT_GAP, ...options.minGapMs }
  const lastCall = new Map<string, number>()
  const chains = new Map<string, Promise<unknown>>()

  /** 同一接口串行排队，两次之间留间隔。 */
  const paced = <T>(key: string, minGap: number, run: () => Promise<T>): Promise<T> => {
    if (minGap <= 0) return run().catch((error: unknown) => Promise.reject(describeFailure(error)))
    const previous = chains.get(key) ?? Promise.resolve()
    const next = previous
      .catch(() => {})
      .then(async () => {
        const wait = (lastCall.get(key) ?? 0) + minGap - Date.now()
        if (wait > 0) await new Promise<void>((resolve) => setTimeout(resolve, wait))
        lastCall.set(key, Date.now())
        return run()
      })
      .catch((error: unknown) => Promise.reject(describeFailure(error)))
    chains.set(key, next)
    return next
  }

  return {
    instruments: (type) =>
      paced('instruments', gap.other, () => client.getInstruments({ instType: type })) as Promise<OkxInstrument[]>,
    tickers: (type) => paced('tickers', gap.other, () => client.getTickers({ instType: type })) as Promise<OkxTicker[]>,
    openInterest: () =>
      paced('openInterest', gap.other, () => client.getOpenInterest({ instType: 'SWAP' })) as Promise<
        OkxOpenInterest[]
      >,
    candles: ({ instId, bar, after, limit, history }) =>
      paced(history ? 'history-candles' : 'candles', history ? gap.historyCandles : gap.candles, () =>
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
    trades: ({ instId, limit }) =>
      paced('trades', gap.other, () => client.getTrades({ instId, limit })) as Promise<OkxTrade[]>,
    historyTrades: ({ instId, by, after, limit }) =>
      paced('history-trades', gap.historyCandles, () =>
        client.getHistoricTrades({ instId, type: by === 'id' ? '1' : '2', after, limit: String(limit) }),
      ) as Promise<OkxTrade[]>,
  }
}
