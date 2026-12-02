// SPDX-License-Identifier: AGPL-3.0-only AND Apache-2.0
// Nasdaq 经济日历（api.nasdaq.com/api/calendar/economicevents）的请求与解析，给标准数据集 macro.calendar（market wire/macro.ts）。
//
// 出处：OpenBB（https://github.com/OpenBB-finance/OpenBB，Apache-2.0，Copyright (c) 2021-2026 OpenBB Inc.），读取日 2026-10-26，
// develop 分支 7df7d0c（许可证全文在同目录 LICENSE-openbb.txt）；原文件 openbb_platform/providers/nasdaq/openbb_nasdaq/models/economic_calendar.py（取数与行的整理）
// 和 openbb_platform/providers/nasdaq/openbb_nasdaq/utils/helpers.py（请求头、rCode 检查）。改写成 TypeScript，保留的做法：
//   - 一天一个请求：?date=YYYY-MM-DD，响应 { data: { rows }, status: { rCode } }，rCode 不是 200 就是失败；
//   - 行 { gmt, country, eventName, actual, consensus, previous, description }，实际值、一致预期、前值里的 &nbsp; 当没有；
//   - gmt 写 All Day、Tentative、24H 的行没有确切时刻（OpenBB 把它们排在当天 00:00）。
// 改动说明（Apache-2.0 第 4 条 b 款）：Python 改写成 TypeScript，去掉 pydantic 与缓存层；和 OpenBB 不一样的地方（2026-10-26 对真接口核对）：
//   - gmt 这一列其实是 UTC−4（美国东部夏令时的钟，全年不变），不是格林威治时间；OpenBB 当 GMT 用，美国数据差 4 小时，依据在下面 NASDAQ_CLOCK_OFFSET_MS。
//   - 周六、周日也取：亚洲的周一早上在这个钟上是周日晚上。
//   - 没有确切时刻的行不收（标准数据集每行都要有公布时刻）。
//   - Nasdaq 不给重要度。importance 是我们自己按事件名分的档（importance.ts），不是 Nasdaq 的。
//   - 数值拆成「数 + 单位」（4.3%、1,728K、2.969T）。
// 这是 nasdaq.com 网页用的接口，不是有文档的 API，随时可能变；格式不对一律当失败报原因，不猜。

import type { Importance } from '@katanaview/market/wire/macro'
import { malformed, UpstreamError } from '../http.ts'
import { classifyImportance } from './importance.ts'

export const NASDAQ_CALENDAR_URL = 'https://api.nasdaq.com/api/calendar/economicevents'
/** 请求头照 OpenBB 的 get_headers('json')（Nasdaq 没有 User-Agent 和 Origin 会拒绝）；User-Agent 固定一个，不随机。 */
export const NASDAQ_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.7',
  Origin: 'https://www.nasdaq.com',
  Referer: 'https://www.nasdaq.com/',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
}

export type CalendarEvent = {
  /** 公布时刻（UTC 毫秒）。 */
  time: number
  /** ISO 3166-1 alpha-2，欧元区 EU；认不得的国家是 null。 */
  country: string | null
  countryName: string
  event: string
  importance: Importance
  previous: number | null
  forecast: number | null
  actual: number | null
  /** %、K、M、B、T；没有单位的指数是 null。 */
  unit: string | null
}

/** Nasdaq 的国家名 → ISO 3166-1 alpha-2（实测 2026-10 的 20 个国家，加上它日历里常见的其余）。 */
const COUNTRIES: Readonly<Record<string, string>> = {
  'United States': 'US',
  'Euro Zone': 'EU',
  'United Kingdom': 'GB',
  Japan: 'JP',
  China: 'CN',
  Germany: 'DE',
  France: 'FR',
  Italy: 'IT',
  Spain: 'ES',
  Canada: 'CA',
  Australia: 'AU',
  'New Zealand': 'NZ',
  Switzerland: 'CH',
  'Hong Kong': 'HK',
  Singapore: 'SG',
  'South Korea': 'KR',
  India: 'IN',
  Brazil: 'BR',
  Russia: 'RU',
  'South Africa': 'ZA',
  Mexico: 'MX',
  Turkey: 'TR',
  Indonesia: 'ID',
  Taiwan: 'TW',
  Sweden: 'SE',
  Norway: 'NO',
  Denmark: 'DK',
  Poland: 'PL',
  Netherlands: 'NL',
  Belgium: 'BE',
  Austria: 'AT',
  Ireland: 'IE',
  Portugal: 'PT',
  Greece: 'GR',
  Finland: 'FI',
  Argentina: 'AR',
  Chile: 'CL',
  Colombia: 'CO',
  Thailand: 'TH',
  Philippines: 'PH',
  Malaysia: 'MY',
  Israel: 'IL',
  'Saudi Arabia': 'SA',
}

// ---- Nasdaq 的钟 → UTC ----

/**
 * Nasdaq 响应里 gmt 这一列的钟：UTC−4，全年不变（不随美国夏令时）。2026-10-26 对真接口实测：
 * 美国初请失业金官方每周四美东 08:30 公布，Nasdaq 在 2026-10-23（夏令时）写 08:30，在 2026-01-09、2026-03-06（冬令时）写 09:30；
 * 美国 ISM 制造业 PMI 官方 10:00 美东，在 2026-11-03（冬令时）写 11:00。（OpenBB 把这一列当格林威治时间，美国数据差 4 小时。）
 * 日期（?date=）也按这个钟分天。待核对：真接口上这条规律是否一直成立；它变了，这里一处改。
 */
export const NASDAQ_CLOCK_OFFSET_MS = -4 * 3_600_000

/** 这一刻在 Nasdaq 的钟上是哪一天 YYYY-MM-DD。 */
export function nasdaqDate(time: number): string {
  return new Date(time + NASDAQ_CLOCK_OFFSET_MS).toISOString().slice(0, 10)
}

/** Nasdaq 的钟上某天某时刻 → UTC 毫秒。 */
export function nasdaqToUtc(date: string, hour: number, minute: number): number {
  return Date.parse(`${date}T00:00:00Z`) + (hour * 60 + minute) * 60_000 - NASDAQ_CLOCK_OFFSET_MS
}

// ---- 值 ----

const BLANK = new Set(['', '-', '--', 'N/A'])
const NUMBER = /^(-?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(%|K|M|B|T)?$/

type Value = { value: number; unit: string | null }

/** 4.3% → { 4.3, '%' }；1,728K → { 1728, 'K' }；空和 &nbsp; 是 null；认不得的写法也是 null（不猜）。 */
export function parseValue(text: string): Value | null {
  const trimmed = text.replaceAll('&nbsp;', '').replaceAll(' ', '').trim()
  if (BLANK.has(trimmed)) return null
  const match = NUMBER.exec(trimmed)
  if (!match) return null
  const value = Number(`${match[1]}${match[2].replaceAll(',', '')}${match[3] ?? ''}`)
  return Number.isFinite(value) ? { value, unit: match[4] ?? null } : null
}

// ---- 一天的响应 ----

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/

const textOf = (value: unknown): string | null => (typeof value === 'string' ? value : null)

/**
 * 一天（Nasdaq 的钟上的日期 YYYY-MM-DD）的响应 → 事件，按时间排。没有确切时刻的行（All Day、Tentative、24H）不收。
 * 一行里实际值、一致预期、前值的单位对不上时，对不上的那个是 null（不换算）。
 */
export function parseNasdaqDay(date: string, payload: unknown): CalendarEvent[] {
  const body = payload as { data?: unknown; status?: { rCode?: unknown } } | null
  if (!body || typeof body !== 'object' || !body.status || typeof body.status !== 'object')
    throw malformed('Nasdaq economic calendar')
  if (body.status.rCode !== 200)
    throw new UpstreamError(`Nasdaq 经济日历回了错误码 ${JSON.stringify(body.status.rCode ?? null)}`)
  const data = body.data as { rows?: unknown } | null
  if (!data || typeof data !== 'object') throw malformed('Nasdaq economic calendar')
  if (data.rows === null || data.rows === undefined) return []
  if (!Array.isArray(data.rows)) throw malformed('Nasdaq economic calendar')
  const events: CalendarEvent[] = []
  for (const item of data.rows as unknown[]) {
    if (!item || typeof item !== 'object') throw malformed('Nasdaq economic calendar')
    const row = item as Record<string, unknown>
    const [gmt, countryName, name] = [textOf(row.gmt), textOf(row.country), textOf(row.eventName)]
    if (gmt === null || countryName === null || name === null) throw malformed('Nasdaq economic calendar')
    const clock = TIME.exec(gmt.trim())
    const event = name.trim()
    if (!clock || event === '') continue
    const values = [row.previous, row.consensus, row.actual].map((cell) => parseValue(textOf(cell) ?? ''))
    const unit = (values.find((value) => value !== null) ?? null)?.unit ?? null
    const [previous, forecast, actual] = values.map((value) => (value && value.unit === unit ? value.value : null))
    events.push({
      time: nasdaqToUtc(date, Number(clock[1]), Number(clock[2])),
      country: COUNTRIES[countryName.trim()] ?? null,
      countryName: countryName.trim(),
      event,
      importance: classifyImportance(event),
      previous,
      forecast,
      actual,
      unit,
    })
  }
  return events.sort((a, b) => a.time - b.time)
}
