// SPDX-License-Identifier: AGPL-3.0-only
// 腾讯行情（免 Key，目前最稳的免费主源，#462 调研笔记第 0、1 节，2026-10-21 读；照事实自己写）：
// - 日、周、月 K 线 /appstock/app/newfqkline/get?param={sym},{day|week|month},{起},{止},{根数},{复权}：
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
//   五档（#2768，parseDepth）：9/10 买一价 / 量 … 17/18 买五，19/20 卖一价 / 量 … 27/28 卖五。量是「手」、四舍五入取整，科创板也是手
//   （2026-12-07 实拉 qt.gtimg.cn 与新浪 hq.sinajs.cn 对照 2026-12-04 收盘的盘口：600000 卖一新浪 26175 股、腾讯 262；688981 买一新浪 4926 股、
//   腾讯 49——科创板的成交量第 6、36 位是股，五档却是手），×100 换成股，零头（不足 100 股的部分）丢了。没有挂单的档写「0.00~0」：
//   封涨停时卖盘五档全是 0（688709、300366），封跌停时买盘全是 0（600691），样例录在 fixtures/tencent-depth.gbk。
//   停牌：开盘价（5）与成交量（6）都是 0 当停牌（待核对：没录到停牌票的真实回包，只在连续竞价时段用这一条）。
// - 北交所：K 线只回最新 1 根、分钟线为空（2026-09-20 实测），北交所的 K 线不走这里（东方财富，见 eastmoney.ts）。
// - 量：K 线是手，科创板是股（symbols.ts 的 volumeScale）。K 线没有成交额。

import type { AuctionLevels } from '@katanaview/market/cn-auction-queue'
import type { Bar } from '@katanaview/market/datafeed'
import type { Quote24h } from '@katanaview/market/instruments'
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
function rowsOf(payload: unknown, symbol: string, key: string) {
  const data = (payload as { data?: unknown } | null)?.data
  if (!data || typeof data !== 'object') throw new UpstreamError('腾讯 K 线回了空响应（可能被限流）')
  const node = (data as Record<string, unknown>)[symbol]
  const rows = node && typeof node === 'object' ? (node as Record<string, unknown>)[key] : undefined
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  if (!Array.isArray(rows)) throw malformed('腾讯 K 线')
  const quote = (node as { qt?: Record<string, unknown> }).qt?.[symbol]
  const stamp = Array.isArray(quote) ? String(quote[30]) : ''
  const price = Array.isArray(quote) ? Number(quote[4]) : NaN
  const reference = (date: string) =>
    Number.isFinite(price) && price > 0 && stamp.slice(0, 8) === date ? { prevClose: price } : {}
  return { rows: rows as unknown[], reference }
}

/** 日、周、月线的一段（不复权）。 */
export function parseDaily(payload: unknown, symbol: AshareSymbol, unit: 'day' | 'week' | 'month'): Bar[] {
  if ((payload as { msg?: unknown } | null)?.msg === 'param error')
    throw new UpstreamError('腾讯 K 线说参数不对（区间过长或代码不存在）')
  const scale = volumeScale(symbol)
  const { rows, reference } = rowsOf(payload, tencentSymbol(symbol), unit)
  return rows.map((row) => {
    const date = Array.isArray(row) ? row[0] : null
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw malformed('腾讯 K 线')
    return {
      ...barOf(row, dailyBarTime(unit, date), scale),
      ...(unit === 'day' ? reference(date.replaceAll('-', '')) : {}),
    }
  })
}

/** 分钟线（最近最多 320 根）。时间标签是北京时间 YYYYMMDDHHMM、柱的结束时刻。 */
export function parseMinutes(payload: unknown, symbol: AshareSymbol, minutes: number): Bar[] {
  const scale = volumeScale(symbol)
  const { rows, reference } = rowsOf(payload, tencentSymbol(symbol), `m${minutes}`)
  return rows.map((row) => {
    const stamp = Array.isArray(row) ? row[0] : null
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
    if (typeof stamp !== 'string' || !/^\d{12}$/.test(stamp)) throw malformed('腾讯分钟线')
    const local = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)} ${stamp.slice(8, 10)}:${stamp.slice(10, 12)}`
    return { ...barOf(row, minuteBarTime(minutes, local), scale), ...reference(stamp.slice(0, 8)) }
  })
}

export type TencentQuote = Quote24h & {
  /** 腾讯每条都给昨收（没有就是格式变了，parseQuotes 抛）。 */
  prevClose: number
  /** 交易所口径的涨停价、跌停价（没有涨跌幅限制的是 null）。 */
  limitUp: number | null
  limitDown: number | null
  /** 当天最高价；还没有成交的是 null。 */
  high: number | null
  /** 行情时间（北京时间 YYYYMMDDHHMMSS）。 */
  stamp: string
  /** 集合竞价要的几档，意思见市场包 cn-auction-queue.ts。 */
  auction: AuctionLevels
  name: string
  /** 今开、最高、最低（元；没有成交的是 null，#2689 盘中异动判炸板、翘板用）。字段位置 5、33、34（2026-12-05 对照腾讯快照的字段表）。 */
  open: number | null
  low: number | null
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

/** 腾讯五档的量是手（科创板也是，见文件头），一手 100 股。 */
const DEPTH_LOT = 100
const lotsOf = (value: string | undefined) => (optional(value) ?? 0) * DEPTH_LOT

/** 价：没有的上游写 0；没有涨跌幅限制的新股，涨跌停价写 -1（2026-12-25 实拉 301639、688815）。都是 null。 */
const priceOf = (value: string | undefined): number | null => {
  const parsed = optional(value)
  return parsed !== null && parsed > 0 ? parsed : null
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
      high: priceOf(fields[33]),
      limitUp: priceOf(fields[47]),
      limitDown: priceOf(fields[48]),
      stamp: fields[30],
      // 停牌的认法同五档（见文件头，待核对）；9:30 前（含竞价）没成交是常态，按报价时刻不认。
      ...(isHalted(fields) ? { halted: true } : {}),
      auction: {
        volume: scaled(optional(fields[6]), lots) ?? 0,
        bid1: scaled(optional(fields[10]), DEPTH_LOT),
        bid1Price: optional(fields[9]) ?? 0,
        bid2: lotsOf(fields[12]),
        ask1: lotsOf(fields[20]),
        ask1Price: optional(fields[19]) ?? 0,
        ask2: lotsOf(fields[22]),
      },
      name: fields[1],
      open: optional(fields[5]) || null,
      low: optional(fields[34]) || null,
      volume: scaled(optional(fields[36]), lots),
      turnoverRate: optional(fields[38]),
      volumeRatio: optional(fields[49]),
      marketCap: scaled(optional(fields[45]), YI),
      floatMarketCap: scaled(optional(fields[44]), YI),
    })
  }
  return quotes
}

/** 一只票的五档快照（#2768）：量换成股，没有挂单的档去掉。 */
export type TencentDepth = {
  last: number
  prevClose: number
  /** 行情时间（北京时间 YYYYMMDDHHMMSS）。 */
  stamp: string
  /** 开盘价与成交量（第 6 位）都是 0：当停牌（待核对，见文件头）。 */
  halted: boolean
  bids: { price: number; qty: number }[]
  asks: { price: number; qty: number }[]
}

/** 停牌的认法，快照和五档共用：开盘价、成交量都是 0。9:30 前（含竞价）没成交是常态，按报价时刻不认。 */
const isHalted = (fields: readonly string[]) =>
  (fields[30] ?? '').slice(8, 12) >= '0930' && optional(fields[5]) === 0 && optional(fields[6]) === 0

/** 行情快照的原文 → 每个品种的五档（键是腾讯写法）；同 parseQuotes 的格式检查。 */
export function parseDepth(text: string): Map<string, TencentDepth> {
  const out = new Map<string, TencentDepth>()
  for (const line of text.split(';')) {
    const match = /v_([a-z]{2}\d{6})="([^"]*)"/.exec(line)
    if (!match) continue
    const fields = match[2].split('~')
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
    if (fields.length < 49) throw malformed('腾讯五档')
    const last = optional(fields[3])
    const prevClose = optional(fields[4])
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
    if (last === null || prevClose === null || !/^\d{14}$/.test(fields[30])) throw malformed('腾讯五档')
    const side = (from: number) => {
      const levels: { price: number; qty: number }[] = []
      for (let at = from; at < from + 10; at += 2) {
        const price = optional(fields[at])
        const lots = optional(fields[at + 1])
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
        if (price === null || lots === null) throw malformed('腾讯五档')
        if (price > 0 && lots > 0) levels.push({ price, qty: lots * DEPTH_LOT })
      }
      return levels
    }
    out.set(match[1], {
      last,
      prevClose,
      stamp: fields[30],
      halted: isHalted(fields),
      bids: side(9),
      asks: side(19),
    })
  }
  return out
}

/** 一天的分时：日子（YYYY-MM-DD）、昨收、每分钟一点（HH:MM、价、累计成交额；上游不给成交额的品种是 null）。 */
export type TencentDay = {
  date: string
  prevClose: number | null
  /** cumVolume 是到这一分钟的累计量（上游的单位：手，科创板是股；盘中分钟信号 minute-signals.ts 换成股用）。 */
  points: readonly { clock: string; price: number; cumVolume?: number | null; cumAmount: number | null }[]
}
export type TencentDays = { name: string | null; days: readonly TencentDay[] }

/**
 * 分时 /appstock/app/day/query?code={sym}（2026-11-12 实测，照事实自己写）：data[sym].data 是最近 5 个交易日，新的在前，
 * 每天 {date: YYYYMMDD, prec: 昨收, data: ["HHMM 价 累计量 累计额", …]}；指数一天 242 点（09:30–11:30、13:00–15:00），
 * 主板股票多出 15:01–15:30 的盘后固定价格交易（这里不收）；北交所的点只有「HHMM 价 累计量」三段，没有成交额。
 * data[sym].qt[sym] 是行情快照的数组，第 1 位是名字。
 */
export function parseDays(payload: unknown, symbol: AshareSymbol): TencentDays {
  const code = tencentSymbol(symbol)
  const node = (payload as { data?: Record<string, unknown> } | null)?.data?.[code] as
    | { data?: unknown; qt?: Record<string, unknown> }
    | undefined
  if (!node || typeof node !== 'object') throw new UpstreamError('腾讯分时回了空响应（可能被限流）')
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  if (!Array.isArray(node.data)) throw malformed('腾讯分时')
  const quote = node.qt?.[code]
  const name = Array.isArray(quote) && typeof quote[1] === 'string' && quote[1] !== '' ? quote[1] : null
  const days = node.data.map((day): TencentDay => {
    const record = day as { date?: unknown; prec?: unknown; data?: unknown } | null
    const ymd = typeof record?.date === 'string' ? record.date : ''
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
    if (!/^\d{8}$/.test(ymd) || !Array.isArray(record?.data)) throw malformed('腾讯分时')
    const points = []
    for (const line of record.data as unknown[]) {
      const cells = typeof line === 'string' ? line.split(' ') : []
      const clock = cells[0] ?? ''
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
      if (!/^\d{4}$/.test(clock) || cells.length < 3) throw malformed('腾讯分时')
      if (clock > '1500') continue
      const price = Number(cells[1])
      const amount = cells.length >= 4 ? Number(cells[3]) : Number.NaN
      const volume = Number(cells[2])
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
      if (!Number.isFinite(price)) throw malformed('腾讯分时')
      points.push({
        clock: `${clock.slice(0, 2)}:${clock.slice(2)}`,
        price,
        cumVolume: Number.isFinite(volume) ? volume : null,
        cumAmount: Number.isFinite(amount) ? amount : null,
      })
    }
    const prevClose = Number(record.prec)
    return {
      date: `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`,
      prevClose: Number.isFinite(prevClose) && prevClose > 0 ? prevClose : null,
      points,
    }
  })
  return { name, days }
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
  /** 最近几个交易日的分时（新的在前，盘中的当天在第一项）。 */
  days(symbol: AshareSymbol, signal?: AbortSignal): Promise<TencentDays>
  /** 一批品种的行情快照（调用方分批，每批不超过 QUOTE_BATCH）；timeoutMs 不给是请求口的默认。 */
  quotes(symbols: readonly AshareSymbol[], signal?: AbortSignal, timeoutMs?: number): Promise<Map<string, TencentQuote>>
  /** 一批品种的五档（同一个行情快照接口，调用方分批，每批不超过 QUOTE_BATCH）。 */
  depth(symbols: readonly AshareSymbol[], signal?: AbortSignal, timeoutMs?: number): Promise<Map<string, TencentDepth>>
}

export type TencentUrls = { kline: readonly string[]; quote: string }

export function createTencent(
  provider: Provider,
  urls: TencentUrls = { kline: TENCENT_KLINE_HOSTS, quote: TENCENT_QUOTE_URL },
  now = Date.now,
  /** 各入口冷却到什么时候；几条请求队问同一批入口时共用一份，一条被限流另一条也停。 */
  coolingUntil = new Map<string, number>(),
): Tencent {
  /** 按顺序试入口；一个入口出错就冷却它、换下一个。全都不行时抛最后一个原因。 */
  async function kline<T>(
    path: string,
    query: string,
    parse: (payload: unknown) => T,
    signal?: AbortSignal,
  ): Promise<T> {
    let last: unknown = new UpstreamError('腾讯 K 线的入口都在冷却（刚被限流），稍后再试')
    for (const host of urls.kline) {
      if ((coolingUntil.get(host) ?? 0) > now()) continue
      try {
        return await provider.request(`${host}${path}?${query}`, (body) => parse(decodeJson(body)), {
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
        '/appstock/app/newfqkline/get',
        `param=${tencentSymbol(symbol)},${unit},${from},${to},${Math.min(count, DAILY_MAX)},`,
        (payload) => parseDaily(payload, symbol, unit),
        signal,
      ),
    minutes: (symbol, minutes, count, signal) =>
      kline(
        '/appstock/app/kline/mkline',
        `param=${tencentSymbol(symbol)},m${minutes},,${Math.min(count, MINUTE_MAX)}`,
        (payload) => parseMinutes(payload, symbol, minutes),
        signal,
      ),
    days: async (symbol, signal) => {
      // 一只票的内容认不得，换入口也一样，不是入口坏了：不冷却入口、不记熔断，不连累排在后面的票。
      const got = await kline(
        '/appstock/app/day/query',
        `code=${tencentSymbol(symbol)}`,
        (payload) => {
          try {
            return parseDays(payload, symbol)
          } catch (error) {
            if (error instanceof UpstreamError && error.failure === 'format_changed') return error
            throw error
          }
        },
        signal,
      )
      if (got instanceof Error) throw got
      return got
    },
    quotes: (symbols, signal, timeoutMs) =>
      provider.request(urls.quote + symbols.map(tencentSymbol).join(','), (body) => parseQuotes(decodeGbk(body)), {
        signal,
        timeoutMs,
        headers: TENCENT_HEADERS,
      }),
    depth: (symbols, signal, timeoutMs) =>
      provider.request(urls.quote + symbols.map(tencentSymbol).join(','), (body) => parseDepth(decodeGbk(body)), {
        signal,
        timeoutMs,
        headers: TENCENT_HEADERS,
      }),
  }
}
