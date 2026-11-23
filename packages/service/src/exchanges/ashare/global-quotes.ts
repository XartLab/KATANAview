// SPDX-License-Identifier: AGPL-3.0-only
// 隔夜外盘 cn.overseas、全球指数 cn.globalIndices、国内期货主连 cn.futures（#2166，标准定义在 market wire/cn/premarket.ts）。
// 上游（2026-11-20 从本机实测响应读，照事实自己写；字段含义里标「待核对」的是按位置推的、没有上游文档）：
// - 腾讯行情 qt.gtimg.cn/q=usDJI,usIXIC,usINX,hkHSI,hkHSTECH,sh000001…（GBK，`~` 分隔）：1 名称、3 现价、4 昨收、30 报价时间、31 涨跌额、32 涨跌幅%。
//   报价时间的时区随市场：美股是美东时间（2026-11-19 17:15:59 与新浪写的「Nov 19 05:16PM EST」对得上），港股是香港时间（YYYY/MM/DD HH:MM:SS），
//   A 股指数是北京时间（14 位数字）。腾讯的 usVIX 是停在 2026-09 的旧数，不用，VIX 取新浪。
// - 新浪行情 hq.sinajs.cn/list=…（要 Referer，GBK，`var hq_str_{代码}="a,b,c";`，取不到的代码回空串）：
//   - znb_{代码} 全球指数：0 名称、1 现价、2 涨跌额、3 涨跌幅%；日期时间在第 6、7 位（北京时间：富时、DAX 这些欧洲市场的 00:30 是当地 17:30，对得上）；
//     有的指数只有前 6 位、没有日期时间（SMI、台湾、越南…），这样的报价时刻写 null，不拿取数时刻顶。
//   - hf_{代码} 外盘期货与商品：0 现价、6 时间、7 昨结算、12 日期、13 名称（北京时间）；涨跌幅 = 现价 / 昨结算 − 1，昨结算的口径待核对。
//   - nf_{代码}0 国内期货主连：0 名称、1 时间 HHMMSS、8 现价、10 昨结算、13 持仓量、14 成交量、15 交易所、17 日期（北京时间；
//     字段位置同 AKShare 的 futures_zh_spot 列序）。今日涨跌幅 = 现价 / 昨结算 − 1。
// - 国内期货日线 stock2.finance.sina.com.cn/futures/api/json.php/IndexService.getInnerFuturesDailyKLine?symbol=RB0：
//   [[日期, 开, 高, 低, 收, 量], …] 从 2009 年起整段给（每个品种约 250KB），没有区间参数，所以按品种缓存一整天。
// 这些都是公开网页接口，不是官方 API。每一项取不到就占一行、数值列是 null（不悄悄少行）；整家上游都取不到才整张失败，写原因。

import { CN_FUTURES, CN_GLOBAL_INDICES, CN_OVERSEAS } from '@katanaview/market/wire/cn/premarket'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { decodeGbk, decodeJson, UpstreamError, type Provider } from '../http.ts'
import { createTableCache } from './table-cache.ts'

export const SINA_QUOTE_URL = 'https://hq.sinajs.cn/list='
export const SINA_FUTURES_KLINE_URL =
  'https://stock2.finance.sina.com.cn/futures/api/json.php/IndexService.getInnerFuturesDailyKLine'
export const SINA_QUOTE_HEADERS = { Referer: 'https://finance.sina.com.cn/' }

const BEIJING = 8 * 3_600_000
/** 隔夜外盘与全球指数的缓存：盘前看的是几分钟内的数，60 秒够新（同全市场快照盘中的 60 秒）。 */
const QUOTE_TTL = 60_000
/** 期货日线的缓存：过了一个交易日才多一根，6 小时重取一次（自定，日内用不到更勤）。 */
const KLINE_TTL = 6 * 3_600_000

// 原因写在 new …Error 里（决策记录 0034 只放行这里的中文）。
const changed = (what: string) => new UpstreamError(`${what}的格式不对，接口可能变了`, 'format_changed')

type Quote = {
  name: string | null
  last: number
  change: number
  changePercent: number | null
  quoteTime: number | null
}

const finite = (text: string | undefined): number | null => {
  if (text === undefined || text.trim() === '') return null
  const value = Number(text)
  return Number.isFinite(value) ? value : null
}

/** 北京时间 'YYYY-MM-DD' + 'HH:MM:SS' → 毫秒 epoch。 */
const beijing = (date: string | undefined, time: string | undefined): number | null =>
  date && time && /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}:\d{2}$/.test(time)
    ? Date.parse(`${date}T${time}Z`) - BEIJING
    : null

/** 美东时间的偏移（小时，西为负）：美国夏令时是 3 月第二个周日到 11 月第一个周日（当地 02:00 切换，这里按当天 0 点粗分，报价都在收盘后几小时不撞切换点）。 */
export function easternOffset(year: number, month: number, day: number): number {
  const nthSunday = (m: number, n: number) => {
    const first = new Date(Date.UTC(year, m - 1, 1)).getUTCDay()
    return 1 + ((7 - first) % 7) + (n - 1) * 7
  }
  const start = nthSunday(3, 2)
  const end = nthSunday(11, 1)
  const key = month * 100 + day
  return key >= 300 + start && key < 1100 + end ? -4 : -5
}

/** 腾讯美股的报价时间（美东，YYYY-MM-DD HH:MM:SS）→ 毫秒 epoch。 */
function easternTime(text: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(text)
  if (!match) return null
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number)
  return Date.UTC(year, month - 1, day, hour, minute, second) - easternOffset(year, month, day) * 3_600_000
}

/** 腾讯行情的原文 → 键（v_ 后面的）到字段数组；回了 v_pv_none_match 的代码没有条目。 */
export function parseTencentFields(text: string): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const line of text.split(';')) {
    const match = /v_([A-Za-z.]+\w*)="([^"]*)"/.exec(line)
    if (match && match[2].includes('~')) map.set(match[1], match[2].split('~'))
  }
  return map
}

/** 腾讯美股、港股、A 股指数的一条 → 报价；字段不够或现价、昨收不是数是格式变了。 */
export function tencentQuote(code: string, fields: string[]): Quote {
  const last = finite(fields[3])
  const prev = finite(fields[4])
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  if (fields.length < 33 || last === null || prev === null) throw changed(`腾讯行情 ${code}`)
  const stamp = fields[30] ?? ''
  const quoteTime = code.startsWith('us')
    ? easternTime(stamp)
    : /^\d{14}$/.test(stamp)
      ? beijing(
          `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`,
          `${stamp.slice(8, 10)}:${stamp.slice(10, 12)}:${stamp.slice(12, 14)}`,
        )
      : /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}$/.test(stamp)
        ? beijing(stamp.slice(0, 10).replaceAll('/', '-'), stamp.slice(11))
        : null
  return {
    name: fields[1] || null,
    last,
    change: finite(fields[31]) ?? last - prev,
    changePercent: finite(fields[32]) ?? (prev === 0 ? null : (last / prev - 1) * 100),
    quoteTime,
  }
}

/** 新浪行情的原文 → 代码到字段数组；空串（上游没有这个代码）没有条目。 */
export function parseSinaFields(text: string): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const match of text.matchAll(/var hq_str_([^=\s]+)="([^"]*)";/g))
    if (match[2] !== '') map.set(match[1], match[2].split(','))
  return map
}

/** 新浪全球指数 znb_ 的一条。 */
export function sinaIndexQuote(code: string, fields: string[]): Quote {
  const last = finite(fields[1])
  const change = finite(fields[2])
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  if (last === null || change === null) throw changed(`新浪全球指数 ${code}`)
  return {
    name: fields[0] || null,
    last,
    change,
    changePercent: finite(fields[3]),
    quoteTime: beijing(fields[6], fields[7]),
  }
}

/** 新浪外盘期货 hf_ 的一条：涨跌 = 现价 − 昨结算（昨结算的口径待核对）。 */
export function sinaForeignFuture(code: string, fields: string[]): Quote {
  const last = finite(fields[0])
  const prev = finite(fields[7])
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  if (last === null || prev === null || prev === 0) throw changed(`新浪外盘期货 ${code}`)
  return {
    name: fields[13] || null,
    last,
    change: last - prev,
    changePercent: (last / prev - 1) * 100,
    quoteTime: beijing(fields[12], fields[6]),
  }
}

type DomesticFuture = Quote & {
  exchange: string | null
  openInterest: number | null
  volume: number | null
  date: string
}

/** 新浪国内期货主连 nf_ 的一条（字段位置见文件头）。昨结算是 0（还没有）时涨跌是 null。 */
export function sinaDomesticFuture(code: string, fields: string[]): DomesticFuture {
  const last = finite(fields[8])
  const prev = finite(fields[10])
  const clock = fields[1] ?? ''
  const date = fields[17] ?? ''
  if (fields.length < 18 || last === null || prev === null || !/^\d{6}$/.test(clock))
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
    throw changed(`新浪国内期货 ${code}`)
  return {
    name: fields[0] || null,
    last,
    change: prev > 0 ? last - prev : Number.NaN,
    changePercent: prev > 0 ? (last / prev - 1) * 100 : null,
    quoteTime: beijing(date, `${clock.slice(0, 2)}:${clock.slice(2, 4)}:${clock.slice(4, 6)}`),
    exchange: fields[15] || null,
    openInterest: finite(fields[13]),
    volume: finite(fields[14]),
    date,
  }
}

/** 国内期货日线 → 收盘价序列（日期从早到晚）。 */
export function parseFuturesKline(payload: unknown): { date: string; close: number }[] {
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  if (!Array.isArray(payload)) throw changed('新浪期货日线')
  return payload.map((row) => {
    const close = Array.isArray(row) ? finite(String(row[4])) : null
    if (!Array.isArray(row) || typeof row[0] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row[0]) || close === null)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
      throw changed('新浪期货日线')
    return { date: row[0], close }
  })
}

type Listed = { key: string; group: string; fallbackName: string }
type Overseas = Listed & { via: 'tencent' | 'znb' | 'hf'; code: string }

/** 隔夜外盘的项目与次序（自选的清单：任务单列的那几项；美股期货取纳指期货、原油取纽约原油、黄金取纽约黄金）。 */
const OVERSEAS: readonly Overseas[] = [
  { key: 'DJI', group: 'us', fallbackName: 'Dow Jones', via: 'tencent', code: 'usDJI' },
  { key: 'IXIC', group: 'us', fallbackName: 'Nasdaq Composite', via: 'tencent', code: 'usIXIC' },
  { key: 'INX', group: 'us', fallbackName: 'S&P 500', via: 'tencent', code: 'usINX' },
  { key: 'NQ', group: 'futures', fallbackName: 'Nasdaq 100 futures', via: 'hf', code: 'hf_NQ' },
  { key: 'HSI', group: 'hk', fallbackName: 'Hang Seng', via: 'tencent', code: 'hkHSI' },
  { key: 'HSTECH', group: 'hk', fallbackName: 'Hang Seng TECH', via: 'tencent', code: 'hkHSTECH' },
  { key: 'NKY', group: 'asia', fallbackName: 'Nikkei 225', via: 'znb', code: 'znb_NKY' },
  { key: 'KOSPI', group: 'asia', fallbackName: 'KOSPI', via: 'znb', code: 'znb_KOSPI' },
  { key: 'VIX', group: 'volatility', fallbackName: 'VIX', via: 'znb', code: 'znb_VIX' },
  { key: 'CL', group: 'futures', fallbackName: 'NYMEX crude oil', via: 'hf', code: 'hf_CL' },
  { key: 'GC', group: 'futures', fallbackName: 'COMEX gold', via: 'hf', code: 'hf_GC' },
]

/** 全球指数的项目与次序，分中国、亚洲、美洲、欧非（上游没有的指数不列）。 */
const GLOBAL: readonly Overseas[] = [
  { key: '000001', group: 'china', fallbackName: 'SSE Composite', via: 'tencent', code: 'sh000001' },
  { key: '399001', group: 'china', fallbackName: 'SZSE Component', via: 'tencent', code: 'sz399001' },
  { key: '399006', group: 'china', fallbackName: 'ChiNext', via: 'tencent', code: 'sz399006' },
  { key: 'HSI', group: 'china', fallbackName: 'Hang Seng', via: 'tencent', code: 'hkHSI' },
  { key: 'HSTECH', group: 'china', fallbackName: 'Hang Seng TECH', via: 'tencent', code: 'hkHSTECH' },
  { key: 'HSCEI', group: 'china', fallbackName: 'Hang Seng China Enterprises', via: 'tencent', code: 'hkHSCEI' },
  { key: 'TWSE', group: 'china', fallbackName: 'TAIEX', via: 'znb', code: 'znb_TWSE' },
  { key: 'NKY', group: 'asia', fallbackName: 'Nikkei 225', via: 'znb', code: 'znb_NKY' },
  { key: 'KOSPI', group: 'asia', fallbackName: 'KOSPI', via: 'znb', code: 'znb_KOSPI' },
  { key: 'STI', group: 'asia', fallbackName: 'Straits Times', via: 'znb', code: 'znb_STI' },
  { key: 'SENSEX', group: 'asia', fallbackName: 'BSE Sensex', via: 'znb', code: 'znb_SENSEX' },
  { key: 'VNINDEX', group: 'asia', fallbackName: 'VN-Index', via: 'znb', code: 'znb_VNINDEX' },
  { key: 'DJI', group: 'americas', fallbackName: 'Dow Jones', via: 'tencent', code: 'usDJI' },
  { key: 'IXIC', group: 'americas', fallbackName: 'Nasdaq Composite', via: 'tencent', code: 'usIXIC' },
  { key: 'INX', group: 'americas', fallbackName: 'S&P 500', via: 'tencent', code: 'usINX' },
  { key: 'MXX', group: 'americas', fallbackName: 'Mexico IPC', via: 'znb', code: 'znb_MXX' },
  { key: 'FTSE', group: 'emea', fallbackName: 'FTSE 100', via: 'znb', code: 'znb_FTSE' },
  { key: 'DAX', group: 'emea', fallbackName: 'DAX 40', via: 'znb', code: 'znb_DAX' },
  { key: 'CAC', group: 'emea', fallbackName: 'CAC 40', via: 'znb', code: 'znb_CAC' },
  { key: 'IBEX', group: 'emea', fallbackName: 'IBEX 35', via: 'znb', code: 'znb_IBEX' },
  { key: 'AEX', group: 'emea', fallbackName: 'AEX', via: 'znb', code: 'znb_AEX' },
  { key: 'FTSEMIB', group: 'emea', fallbackName: 'FTSE MIB', via: 'znb', code: 'znb_FTSEMIB' },
  { key: 'SMI', group: 'emea', fallbackName: 'SMI', via: 'znb', code: 'znb_SMI' },
]

/**
 * 国内期货主连的品种清单：沪、大、郑、广、能源中心的主要品种的连续合约代码（新浪的 {品种}0）。
 * 清单是这里自己列的（新浪没有「全部品种」的接口，待核对有没有漏的）；2026-11-20 逐个问过，42 个都回了行情。
 */
export const DOMESTIC_FUTURES: readonly string[] = [
  'RB0',
  'HC0',
  'I0',
  'J0',
  'JM0',
  'CU0',
  'AL0',
  'ZN0',
  'NI0',
  'AU0',
  'AG0',
  'SC0',
  'MA0',
  'TA0',
  'PP0',
  'V0',
  'M0',
  'Y0',
  'P0',
  'C0',
  'CF0',
  'SR0',
  'FG0',
  'SA0',
  'SI0',
  'LC0',
  'PS0',
  'EC0',
  'LH0',
  'AP0',
  'SS0',
  'SN0',
  'PB0',
  'BU0',
  'FU0',
  'RU0',
  'UR0',
  'SH0',
  'PX0',
  'PG0',
  'EG0',
  'EB0',
]

const SOURCE = { provider: 'sina', fallback: false } as const
const origin = (note: string) => ({ provider: 'sina', official: false, note })

export const globalQuotesSpecs = (): DatasetSpec[] => [
  describeDataset(CN_OVERSEAS, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: origin(
      "Tencent and Sina quote pages (public web data, not an official API); the quote time is the upstream's, per item",
    ),
  }),
  describeDataset(CN_GLOBAL_INDICES, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: origin(
      'Tencent and Sina quote pages (public web data, not an official API); some indices carry no quote time',
    ),
  }),
  describeDataset(CN_FUTURES, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: origin(
      'Sina continuous contracts and daily bars (public web data, not an official API); change is against the previous settlement',
    ),
  }),
]

export type GlobalQuotesOptions = {
  tencentUrl: string
  sinaQuoteUrl?: string
  sinaKlineUrl?: string
  tencentHeaders?: Record<string, string>
  now?: () => number
}

export function createGlobalQuotes(providers: { tencent: Provider; sina: Provider }, options: GlobalQuotesOptions) {
  const now = options.now ?? Date.now
  const sinaUrl = options.sinaQuoteUrl ?? SINA_QUOTE_URL
  const klineUrl = options.sinaKlineUrl ?? SINA_FUTURES_KLINE_URL
  const cache = createTableCache(now)
  const klines = new Map<string, { at: number; closes: Promise<{ date: string; close: number }[]> }>()

  const tencentFields = (codes: string[]) =>
    providers.tencent.request(options.tencentUrl + codes.join(','), (body) => parseTencentFields(decodeGbk(body)), {
      headers: options.tencentHeaders,
    })
  const sinaFields = (codes: string[]) =>
    providers.sina.request(sinaUrl + codes.join(','), (body) => parseSinaFields(decodeGbk(body)), {
      headers: SINA_QUOTE_HEADERS,
    })

  /** 一张名单取回来：腾讯与新浪各问一次；一家整个取不到，那一家的项目占行、各列 null，两家都不行才整张失败。 */
  async function quotesOf(list: readonly Overseas[]): Promise<Map<string, Quote>> {
    const tencent = [...new Set(list.filter((item) => item.via === 'tencent').map((item) => item.code))]
    const sina = [...new Set(list.filter((item) => item.via !== 'tencent').map((item) => item.code))]
    const [fromTencent, fromSina] = await Promise.allSettled([
      tencent.length ? tencentFields(tencent) : Promise.resolve(new Map<string, string[]>()),
      sina.length ? sinaFields(sina) : Promise.resolve(new Map<string, string[]>()),
    ])
    const failed = [fromTencent, fromSina].flatMap((result) => (result.status === 'rejected' ? [result.reason] : []))
    if (failed.length === 2) throw failed[0]
    const quote = new Map<string, Quote>()
    for (const item of list) {
      const fields = item.via === 'tencent' ? fromTencent : fromSina
      const found =
        fields.status === 'fulfilled' ? fields.value.get(item.via === 'tencent' ? item.code : item.code) : undefined
      if (!found) continue
      quote.set(
        item.code,
        item.via === 'tencent'
          ? tencentQuote(item.code, found)
          : item.via === 'znb'
            ? sinaIndexQuote(item.code, found)
            : sinaForeignFuture(item.code, found),
      )
    }
    if (quote.size === 0)
      throw new UpstreamError('腾讯与新浪都没有给出这张表里的任何一项，接口可能变了', 'format_changed')
    return quote
  }

  const rowOf = (item: Overseas, quote: Quote | undefined, group: 'group' | 'region'): DatasetRow => ({
    key: item.key,
    name: quote?.name ?? item.fallbackName,
    [group]: item.group,
    last: quote?.last ?? null,
    change: quote && Number.isFinite(quote.change) ? quote.change : null,
    changePercent: quote?.changePercent ?? null,
    quoteTime: quote?.quoteTime ?? null,
  })

  const tableOf = (dataset: string, rows: DatasetRow[]): DatasetTable => {
    const at = now()
    const stamps = rows.flatMap((row) => (typeof row.quoteTime === 'number' ? [row.quoteTime] : []))
    return {
      dataset,
      // 最晚的那项的报价时刻；一项都没有时刻就用取数时刻（没有别的可写）。
      asOf: stamps.length > 0 ? Math.min(Math.max(...stamps), at) : at,
      availableAt: at,
      source: SOURCE,
      rows,
    }
  }

  function closesOf(code: string): Promise<{ date: string; close: number }[]> {
    const at = now()
    const hit = klines.get(code)
    if (hit && at - hit.at < KLINE_TTL) return hit.closes
    const entry = {
      at,
      closes: providers.sina.request(`${klineUrl}?symbol=${code}`, (body) => parseFuturesKline(decodeJson(body)), {
        headers: SINA_QUOTE_HEADERS,
      }),
    }
    klines.set(code, entry)
    entry.closes.catch(() => {
      if (klines.get(code) === entry) klines.delete(code)
    })
    return entry.closes
  }

  /** 今日最新价对前 n 个已收盘交易日的收盘价（日线里日期早于今日行情日期的最后 n 根）。 */
  const changeOver = (
    closes: { date: string; close: number }[],
    date: string,
    n: number,
    last: number,
  ): number | null => {
    const done = closes.filter((bar) => bar.date < date)
    const base = done.at(-n)
    return base && base.close > 0 ? (last / base.close - 1) * 100 : null
  }

  return {
    overseas: (): Promise<DatasetTable> =>
      cache(CN_OVERSEAS.id, QUOTE_TTL, async () => {
        const quote = await quotesOf(OVERSEAS)
        return tableOf(
          CN_OVERSEAS.id,
          OVERSEAS.map((item) => rowOf(item, quote.get(item.code), 'group')),
        )
      }),
    globalIndices: (): Promise<DatasetTable> =>
      cache(CN_GLOBAL_INDICES.id, QUOTE_TTL, async () => {
        const quote = await quotesOf(GLOBAL)
        return tableOf(
          CN_GLOBAL_INDICES.id,
          GLOBAL.map((item) => rowOf(item, quote.get(item.code), 'region')),
        )
      }),
    futures: (): Promise<DatasetTable> =>
      cache(CN_FUTURES.id, QUOTE_TTL, async () => {
        const fields = await sinaFields(DOMESTIC_FUTURES.map((code) => `nf_${code}`))
        if (fields.size === 0) throw new UpstreamError('新浪没有给出任何一个期货主连，接口可能变了', 'format_changed')
        const quotes = DOMESTIC_FUTURES.map((code) => {
          const found = fields.get(`nf_${code}`)
          return { code, quote: found ? sinaDomesticFuture(code, found) : null }
        })
        // 日线一个一个取（请求口串行限频）；取不到的品种 3 日、7 日是 null，今日涨幅照样有。
        const rows: DatasetRow[] = []
        for (const { code, quote } of quotes) {
          const closes = quote ? await closesOf(code).catch(() => null) : null
          rows.push({
            key: code,
            name: quote?.name ?? code,
            exchange: quote?.exchange ?? null,
            last: quote?.last ?? null,
            changePercent: quote?.changePercent ?? null,
            change3d: quote && closes ? changeOver(closes, quote.date, 3, quote.last) : null,
            change7d: quote && closes ? changeOver(closes, quote.date, 7, quote.last) : null,
            openInterest: quote?.openInterest ?? null,
            volume: quote?.volume ?? null,
            quoteTime: quote?.quoteTime ?? null,
          })
        }
        return tableOf(CN_FUTURES.id, rows)
      }),
  }
}
