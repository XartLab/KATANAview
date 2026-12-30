// SPDX-License-Identifier: AGPL-3.0-only
// 新浪的 K 线（quotes.sina.cn 的 getKLineData），给 bars.ts 当备用。不要 key。
// - 日线与 1、5、15、30、60 分钟，不复权；量是股（科创板也是，2026-12-30 实拉 688981 当日 27129445，同腾讯）。没有周、月线。
// - 只给最近的若干根，没有起止参数；一次最多 1970 根（同日实测：1970 有数，2000 回 null）。
// - 时刻：日线是日期；分钟线是柱的结束时刻「YYYY-MM-DD HH:MM:SS」，换成开盘时间同东方财富。没有的代码回 null。

import type { Bar } from '@katanaview/market/datafeed'
import { decodeJson, malformed, type Provider } from '../http.ts'
import { dailyBarTime, minuteBarTime, type Period } from './periods.ts'
import { tencentSymbol, type AshareSymbol } from './symbols.ts'

export const SINA_KLINE_URL = 'https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData'
export const SINA_BARS_MAX = 1970

/** 新浪给不给这个周期：周、月线没有。 */
export const sinaServes = (period: Period) => period.kind === 'minute' || period.unit === 'day'

export function parseSinaBars(payload: unknown, period: Period): Bar[] {
  if (payload === null) return []
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  if (!Array.isArray(payload)) throw malformed('新浪 K 线')
  return payload.map((row: Record<string, unknown>) => {
    const label = String(row?.day)
    const time =
      period.kind === 'daily'
        ? /^\d{4}-\d{2}-\d{2}$/.test(label)
          ? dailyBarTime(period.unit, label)
          : Number.NaN
        : /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:00$/.test(label)
          ? minuteBarTime(period.minutes, label.slice(0, 16))
          : Number.NaN
    const bar = {
      time,
      open: Number(row?.open),
      high: Number(row?.high),
      low: Number(row?.low),
      close: Number(row?.close),
      volume: Number(row?.volume),
    }
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
    if (Object.values(bar).some((value) => !Number.isFinite(value))) throw malformed('新浪 K 线')
    return bar
  })
}

export type SinaBars = {
  /** 最近 count 根（不超过 SINA_BARS_MAX）。 */
  recent(symbol: AshareSymbol, period: Period, count: number, signal?: AbortSignal): Promise<Bar[]>
}

export const createSinaBars = (
  provider: Provider,
  url = SINA_KLINE_URL,
  headers: Record<string, string> = {},
): SinaBars => ({
  recent: (symbol, period, count, signal) => {
    const scale = period.kind === 'daily' ? 240 : period.minutes
    return provider.request(
      `${url}?symbol=${tencentSymbol(symbol)}&scale=${scale}&ma=no&datalen=${Math.min(count, SINA_BARS_MAX)}`,
      (body) => parseSinaBars(decodeJson(body), period),
      { signal, headers },
    )
  },
})
