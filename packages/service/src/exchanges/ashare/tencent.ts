// SPDX-License-Identifier: AGPL-3.0-only
// 腾讯行情（免 Key，目前最稳的免费主源，#462 调研笔记第 0、1 节，2026-10-21 读；照事实自己写）：
// - 日、周、月 K 线 /appstock/app/fqkline/get?param={sym},{day|week|month},{起},{止},{根数},{复权}：
//   行是 [日期, 开, 收, 高, 低, 量, …]（注意开收高低的顺序）；单次最多 640 根，超了回 param error，所以长区间分段拉（日 700 天、周 3650 天、月 18250 天一段）。
//   这里只取不复权（复权空着）：腾讯的 qfq 是逐次减分红的等差口径，不能当比例复权用；复权由复权因子另算（#460）。
// - 分钟 K 线 /appstock/app/kline/mkline?param={sym},{m1|m5|m15|m30|m60},,{根数}：只能取最近最多 320 根，没有起止，只有不复权。回溯就这么深，不补假柱。
// - 三个入口（proxy.finance.qq.com/ifzqgtimg、web.ifzq.gtimg.cn、ifzq.gtimg.cn）是同一后端、各自限流；空响应当作被限流，那个入口冷却 2 分钟换下一个。
//   proxy 排第一：2026-10-23 实测，web.ifzq 的 mkline 回 301 跳到 web3.ifzq.gtimg.cn（本机 DNS 解析不了），每次冷却完都要先失败一次；proxy 的日线、分钟线都是 200。
// - 行情快照 qt.gtimg.cn/q=sh600519,sz000001,…（GBK，`~` 分隔，一批不超过 50 个）：3 现价、4 昨收（交易所口径）、5 开、30 时间、32 涨跌幅%、
//   33 高、34 低、35「价/量/额（元）」、37 成交额（万元，取了整）、47 涨停价、48 跌停价。不认识的代码回 v_pv_none_match。
//   成交额取 35 的第三段（精确到元）；没有才用 37 × 1 万（2026-10-23 实测 600519：35 是 5576216948，37 是 557622）。
//   全市场快照另用：1 名称、36 成交量（手，科创板是股，与 K 线同）、38 换手率 %、44 流通市值（亿元）、45 总市值（亿元）、49 量比
//   （2026-10-23 实测 600519：36 是 42491、38 是 0.34、44 与 45 是 16482.20、49 是 1.04）。
// - 北交所：K 线只回最新 1 根、分钟线为空（2026-09-20 实测），北交所的 K 线不走这里（东方财富，见 eastmoney.ts）。
// - 量：K 线是手，科创板是股（symbols.ts 的 volumeScale）。K 线没有成交额。

import type { Bar, Quote24h } from '@katanaview/market'
import { decodeGbk, decodeJson, malformed, UpstreamError, type Provider } from '../http.ts'
import { dailyBarTime, minuteBarTime } from './periods.ts'
import { tencentSymbol, volumeScale, type AshareSymbol } from './symbols.ts'

export const TENCENT_KLINE_HOSTS = [
  'https://proxy.finance.qq.com/ifzqgtimg',
  'https://web.ifzq.gtimg.cn',
  'https://ifzq.gtimg.cn',
] as const
export const TENCENT_QUOTE_URL = 'https://qt.gtimg.cn/q='
export const TENCENT_HEADERS = { Referer: 'https://gu.qq.com/' }
/** 单次最多 640 根；每段的自然日跨度保证不超过它。 */
export const DAILY_SPAN_DAYS = { day: 700, week: 3650, month: 18250 } as const
export const DAILY_MAX = 640
export const MINUTE_MAX = 320
export const QUOTE_BATCH = 50
const HOST_COOL_MS = 120_000

const num = (value: unknown): number => {
  const parsed = typeof value === 'string' || typeof value === 'number' ? Number(value) : Number.NaN
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  if (!Number.isFinite(parsed)) throw malformed('腾讯 K 线')
  return parsed
}

/** K 线的一行 → 柱；time 由调用方按周期算。 */
function barOf(row: unknown, time: number, scale: number): Bar {
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  if (!Array.isArray(row) || row.length < 6) throw malformed('腾讯 K 线')
  return {
    time,
    open: num(row[1]),
    close: num(row[2]),
    high: num(row[3]),
    low: num(row[4]),
    volume: num(row[5]) * scale,
  }
}

/** 取出 data[sym][key] 那一列；没有这个品种的节点或这一列（不是空列表）就是格式变了 / 被限流的空响应。 */
function rowsOf(payload: unknown, symbol: string, key: string): unknown[] {
  const data = (payload as { data?: unknown } | null)?.data
  if (!data || typeof data !== 'object') throw new UpstreamError('腾讯 K 线回了空响应（可能被限流）')
  const node = (data as Record<string, unknown>)[symbol]
  const rows = node && typeof node === 'object' ? (node as Record<string, unknown>)[key] : undefined
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  if (!Array.isArray(rows)) throw malformed('腾讯 K 线')
  return rows
}

/** 日、周、月线的一段（不复权）。 */
export function parseDaily(payload: unknown, symbol: AshareSymbol, unit: 'day' | 'week' | 'month'): Bar[] {
  if ((payload as { msg?: unknown } | null)?.msg === 'param error')
    throw new UpstreamError('腾讯 K 线说参数不对（区间过长或代码不存在）')
  const scale = volumeScale(symbol)
  return rowsOf(payload, tencentSymbol(symbol), unit).map((row) => {
    const date = Array.isArray(row) ? row[0] : null
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw malformed('腾讯 K 线')
    return barOf(row, dailyBarTime(unit, date), scale)
  })
}

/** 分钟线（最近最多 320 根）。时间标签是北京时间 YYYYMMDDHHMM、柱的结束时刻。 */
export function parseMinutes(payload: unknown, symbol: AshareSymbol, minutes: number): Bar[] {
  const scale = volumeScale(symbol)
  return rowsOf(payload, tencentSymbol(symbol), `m${minutes}`).map((row) => {
    const stamp = Array.isArray(row) ? row[0] : null
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
    if (typeof stamp !== 'string' || !/^\d{12}$/.test(stamp)) throw malformed('腾讯分钟线')
    const local = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)} ${stamp.slice(8, 10)}:${stamp.slice(10, 12)}`
    return barOf(row, minuteBarTime(minutes, local), scale)
  })
}

export type TencentQuote = Quote24h & {
  /** 交易所口径的涨停价、跌停价（没有涨跌幅限制的是 null）。 */
  limitUp: number | null
  limitDown: number | null
  /** 行情时间（北京时间 YYYYMMDDHHMMSS）。 */
  stamp: string
  name: string
  /** 成交量（股）。 */
  volume: number | null
  /** 换手率（%）、量比；没有的是 null。 */
  turnoverRate: number | null
  volumeRatio: number | null
  /** 总市值、流通市值（元）；指数、基金没有是 null。 */
  marketCap: number | null
  floatMarketCap: number | null
}

const YI = 100_000_000
const scaled = (value: number | null, by: number) => (value === null ? null : value * by)

const optional = (value: string | undefined): number | null => {
  if (value === undefined || value.trim() === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** 行情快照的原文 → 每个品种一条（键是腾讯写法）；不认识的代码没有条目。字段数不够、关键数不是数字就是格式变了。 */
export function parseQuotes(text: string): Map<string, TencentQuote> {
  const quotes = new Map<string, TencentQuote>()
  for (const line of text.split(';')) {
    const match = /v_([a-z]{2}\d{6})="([^"]*)"/.exec(line)
    if (!match) continue
    const fields = match[2].split('~')
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
    if (fields.length < 49) throw malformed('腾讯行情')
    const last = optional(fields[3])
    const prevClose = optional(fields[4])
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
    if (last === null || prevClose === null || !/^\d{14}$/.test(fields[30])) throw malformed('腾讯行情')
    const amount = optional(fields[35].split('/')[2]) ?? (optional(fields[37]) ?? 0) * 10_000
    // 科创板（sh688、sh689）的量是股，别的是手（symbols.ts 的 volumeScale）。
    const lots = /^sh68[89]/.test(match[1]) ? 1 : 100
    quotes.set(match[1], {
      last,
      prevClose,
      changePercent: optional(fields[32]) ?? 0,
      quoteVolume: amount,
      limitUp: optional(fields[47]) || null,
      limitDown: optional(fields[48]) || null,
      stamp: fields[30],
      name: fields[1],
      volume: scaled(optional(fields[36]), lots),
      turnoverRate: optional(fields[38]),
      volumeRatio: optional(fields[49]),
      marketCap: scaled(optional(fields[45]), YI),
      floatMarketCap: scaled(optional(fields[44]), YI),
    })
  }
  return quotes
}

export type Tencent = {
  /** from / to 是 'YYYY-MM-DD'（都空着 = 最近 count 根）；count 不超过 640。 */
  daily(
    symbol: AshareSymbol,
    unit: 'day' | 'week' | 'month',
    range: { from: string; to: string; count: number },
    signal?: AbortSignal,
  ): Promise<Bar[]>
  minutes(symbol: AshareSymbol, minutes: number, count: number, signal?: AbortSignal): Promise<Bar[]>
  /** 一批品种的行情快照（调用方分批，每批不超过 QUOTE_BATCH）。 */
  quotes(symbols: readonly AshareSymbol[], signal?: AbortSignal): Promise<Map<string, TencentQuote>>
}

export type TencentUrls = { kline: readonly string[]; quote: string }

export function createTencent(
  provider: Provider,
  urls: TencentUrls = { kline: TENCENT_KLINE_HOSTS, quote: TENCENT_QUOTE_URL },
  now = Date.now,
): Tencent {
  const coolingUntil = new Map<string, number>()

  /** 按顺序试入口；一个入口出错就冷却它、换下一个。全都不行时抛最后一个原因。 */
  async function kline<T>(
    path: string,
    param: string,
    parse: (payload: unknown) => T,
    signal?: AbortSignal,
  ): Promise<T> {
    let last: unknown = new UpstreamError('腾讯 K 线的入口都在冷却（刚被限流），稍后再试')
    for (const host of urls.kline) {
      if ((coolingUntil.get(host) ?? 0) > now()) continue
      try {
        return await provider.request(`${host}${path}?param=${param}`, (body) => parse(decodeJson(body)), {
          signal,
          headers: TENCENT_HEADERS,
        })
      } catch (error) {
        if (signal?.aborted) throw error
        coolingUntil.set(host, now() + HOST_COOL_MS)
        last = error
      }
    }
    throw last
  }

  return {
    daily: (symbol, unit, { from, to, count }, signal) =>
      kline(
        '/appstock/app/fqkline/get',
        `${tencentSymbol(symbol)},${unit},${from},${to},${Math.min(count, DAILY_MAX)},`,
        (payload) => parseDaily(payload, symbol, unit),
        signal,
      ),
    minutes: (symbol, minutes, count, signal) =>
      kline(
        '/appstock/app/kline/mkline',
        `${tencentSymbol(symbol)},m${minutes},,${Math.min(count, MINUTE_MAX)}`,
        (payload) => parseMinutes(payload, symbol, minutes),
        signal,
      ),
    quotes: (symbols, signal) =>
      provider.request(urls.quote + symbols.map(tencentSymbol).join(','), (body) => parseQuotes(decodeGbk(body)), {
        signal,
        headers: TENCENT_HEADERS,
      }),
  }
}
