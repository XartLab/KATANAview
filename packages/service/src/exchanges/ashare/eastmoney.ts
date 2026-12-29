// SPDX-License-Identifier: AGPL-3.0-only
// 东方财富的 K 线（免 Key）：北交所的 K 线只有它（腾讯不给北交所），沪深的 K 线在腾讯失败时也用它补。
// 2026-09 起东方财富 push2 系整体不稳（断连、成片失败，结果因出口 IP 而异），所以只当备源（#462 调研笔记第 0 节）。
// 接口（同笔记第 1 节，2026-10-21 读，照事实自己写）：push2his.eastmoney.com/api/qt/stock/kline/get
//   secid（沪 1.、深京 0.）、klt（101/102/103 日周月，1/5/15/30/60 分钟）、fqt=0 不复权、beg / end（YYYYMMDD，0 与 20500101 是不限）、lmt（end 往前最多几根）、
//   fields2=f51..f57：data.klines 是 CSV 行「日期,开,收,高,低,量（手）,额（元）」，分钟线的日期是「YYYY-MM-DD HH:MM」（柱的结束时刻）。
//   没有这个品种或这段没数据时 data 是 null；rc 不是 0 是失败。
// 请求头带 Referer: https://quote.eastmoney.com/；全部请求排一队串行，两次之间至少 1.2 秒加抖动（provider 里做）。

import type { Bar } from '@katanaview/market/datafeed'
import { decodeJson, malformed, UpstreamError, type Provider } from '../http.ts'
import { dailyBarTime, minuteBarTime, type Period } from './periods.ts'
import { eastmoneySecid, type AshareSymbol } from './symbols.ts'

export const EASTMONEY_KLINE_URL = 'https://push2his.eastmoney.com/api/qt/stock/kline/get'
export const EASTMONEY_HEADERS = { Referer: 'https://quote.eastmoney.com/' }

/** 一次最多要几根（lmt）：沿用 bars.ts 原来的上限，未单独实测过更大的值（待核对）。 */
export const EASTMONEY_MAX = 5000

const KLT: Record<string, number> = { day: 101, week: 102, month: 103 }

const kltOf = (period: Period) => (period.kind === 'daily' ? KLT[period.unit] : period.minutes)

/** 量的单位都是手，科创板也是（腾讯的科创板才是股）：2026-12-30 实拉 688981 当日 271294，腾讯同一天 27129445。 */
const LOT = 100

/** K 线响应 → 柱。data 为 null 是「没有数据」（空数组），rc 不是 0、行认不出是格式变了。 */
export function parseKlines(payload: unknown, symbol: AshareSymbol, period: Period): Bar[] {
  const body = payload as { rc?: unknown; data?: { klines?: unknown } | null } | null
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  if (!body || typeof body !== 'object') throw malformed('东方财富 K 线')
  if (body.rc !== 0) throw new UpstreamError(`东方财富 K 线回了错误码 ${String(body.rc)}`)
  if (body.data === null || body.data === undefined) return []
  const lines = body.data.klines
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  if (!Array.isArray(lines)) throw malformed('东方财富 K 线')
  return lines.map((line) => {
    const cells = typeof line === 'string' ? line.split(',') : []
    const values = cells.slice(1, 6).map(Number)
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
    if (cells.length < 6 || values.some((value) => !Number.isFinite(value))) throw malformed('东方财富 K 线')
    const [open, close, high, low, volume] = values
    const label = cells[0]
    const time =
      period.kind === 'daily'
        ? /^\d{4}-\d{2}-\d{2}$/.test(label)
          ? dailyBarTime(period.unit, label)
          : Number.NaN
        : /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(label)
          ? minuteBarTime(period.minutes, label)
          : Number.NaN
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
    if (Number.isNaN(time)) throw malformed('东方财富 K 线')
    return { time, open, high, low, close, volume: volume * LOT }
  })
}

export type Eastmoney = {
  /** end（YYYYMMDD 或 20500101）往前最多 limit 根，起点不早于 begin（YYYYMMDD 或 0）。 */
  klines(
    symbol: AshareSymbol,
    period: Period,
    begin: string,
    end: string,
    limit: number,
    signal?: AbortSignal,
  ): Promise<Bar[]>
}

export function createEastmoney(provider: Provider, url = EASTMONEY_KLINE_URL): Eastmoney {
  return {
    klines(symbol, period, begin, end, limit, signal) {
      const query = new URLSearchParams({
        secid: eastmoneySecid(symbol),
        klt: String(kltOf(period)),
        fqt: '0',
        beg: begin,
        end,
        lmt: String(limit),
        fields1: 'f1,f2,f3',
        fields2: 'f51,f52,f53,f54,f55,f56,f57',
      })
      return provider.request(`${url}?${query.toString()}`, (body) => parseKlines(decodeJson(body), symbol, period), {
        signal,
        headers: EASTMONEY_HEADERS,
      })
    },
  }
}
