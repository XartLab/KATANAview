// SPDX-License-Identifier: AGPL-3.0-only
// 官方日参考数据（2026-12-22 核对）。只提供目录和最近两次公布值，不是可下单的场所或实时行情。
import type { AssetClass } from '@katanaview/market/catalog'
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import type { Directory } from '@katanaview/market/wire/source'

type Days = Map<string, Map<string, number>>
const beijingDate = (time: number) => new Date(time + 8 * 3600_000).toISOString().slice(0, 10)

function day(days: Days, date: string) {
  const time = Date.parse(date)
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date || date > beijingDate(Date.now()))
    return null
  let values = days.get(date)
  if (!values) {
    values = new Map()
    days.set(date, values)
  }
  return values
}

async function load(url: string, signal: AbortSignal, parse: (text: string) => Days): Promise<Days> {
  try {
    const response = await fetch(url, { signal, redirect: 'error' })
    if (response.ok) return parse(await response.text())
  } catch {
    // 目录与上游是否在线无关。请求失败、取消或响应不合约定都不产生报价。
  }
  return new Map()
}

function directory(instruments: Instrument[], days: Days): Directory {
  const quotes = new Map<string, Quote24h>()
  const [date, previous] = [...days.keys()].sort().reverse()
  for (const instrument of instruments) {
    const last = days.get(date)?.get(instrument.code)
    const prevClose = days.get(previous)?.get(instrument.code)
    if (last === undefined || prevClose === undefined || prevClose === 0) continue
    const changePercent = ((last - prevClose) / Math.abs(prevClose)) * 100
    if (!Number.isFinite(changePercent)) continue
    // Quote24h 的成交额必填；参考指标没有成交，0 不表示来源提供了成交统计。
    quotes.set(instrument.ref, { last, prevClose, changePercent, quoteVolume: 0 })
    instrument.name += ' ' + date
  }
  return { instruments, quotes }
}

// 这里只是参考读数的展示分辨率，不提供交易规格。收益率直接使用上游的百分数值。
function bond(venue: 'UST' | 'CGB', term: string): Instrument {
  const us = venue === 'UST'
  const code = (us ? 'US' : 'CN') + term
  /* oxlint-disable katana-i18n/no-cjk-literal -- 供品种搜索的中文简称，和行情里的证券简称一样不随界面语言变 */
  const period = term === '6W' ? '1.5个月' : term.replace('M', '个月').replace('Y', '年')
  const name = (us ? '美国财政部' : '中国财政部·中债') + ' ' + period + '期国债收益率（% · 日参考）'
  /* oxlint-enable katana-i18n/no-cjk-literal */
  return {
    ref: code + '.' + venue,
    code,
    symbol: code,
    venue,
    category: 'bonds' as AssetClass,
    product: 'spot',
    base: code,
    quote: '%',
    precision: us ? 2 : 4,
    tickSize: us ? 0.01 : 0.0001,
    name,
  }
}

// https://home.treasury.gov/treasury-daily-interest-rate-xml-feed
// 2025-02-18 起的 1.5 月期以六周国库券为基准。30YEARDISPLAY 只是重复的显示列。
const treasury =
  'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value='
const usTerms = ['1M', '6W', '2M', '3M', '4M', '6M', '1Y', '2Y', '3Y', '5Y', '7Y', '10Y', '20Y', '30Y']

function treasuryDays(xml: string): Days {
  const days: Days = new Map()
  for (const [, entry] of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/g)) {
    const date = entry.match(/<d:NEW_DATE\b[^>]*>(\d{4}-\d{2}-\d{2})[T<]/)?.[1]
    const row = date && day(days, date)
    if (!row) continue
    for (const [, field, value] of entry.matchAll(
      /<d:BC_(\d+(?:_5)?(?:MONTH|YEAR))\b[^>]*>\s*(-?\d+(?:\.\d+)?)\s*<\/d:BC_\1>/g,
    )) {
      const term = field === '1_5MONTH' ? '6W' : field.replace('MONTH', 'M').replace('YEAR', 'Y')
      row.set('US' + term, Number(value))
    }
  }
  return days
}

export async function usYields(signal: AbortSignal): Promise<Directory> {
  const now = new Date()
  const year = now.getUTCFullYear()
  const days = await load(treasury + year, signal, treasuryDays)
  // 元旦前后的两个公布日可能分属两年。
  if (now.getUTCMonth() === 0 && days.size < 2 && !signal.aborted) {
    for (const [date, row] of await load(treasury + (year - 1), signal, treasuryDays)) days.set(date, row)
  }
  return directory(
    usTerms.map((term) => bond('UST', term)),
    days,
  )
}

// https://yield.chinabond.com.cn/cbweb-czb-web/czb/moreInfo?locale=cn_ZH&nameType=1
// 「y-z 坐标」的九个关键期限。dcq 单位为年，时间戳是北京时间零点，直接读原始四位精度。
const chinaBond = 'https://yield.chinabond.com.cn/cbweb-czb-web/czb/czbQueryYz?zblx=yz&gjqx=0'
const cnTerms = new Map([
  [0.25, '3M'],
  [0.5, '6M'],
  ...[1, 2, 3, 5, 7, 10, 30].map((years) => [years, years + 'Y'] as const),
])

function chinaDays(text: string): Days {
  const days: Days = new Map()
  for (const line of JSON.parse(text)) {
    const term = cnTerms.get(line?.dcq)
    if (line?.ycDefId !== '2c9081e50a2f9606010a3068cae70001' || !term || !Array.isArray(line.seriesData)) continue
    for (const point of line.seriesData) {
      if (!Array.isArray(point) || !Number.isSafeInteger(point[0]) || !Number.isFinite(point[1])) continue
      day(days, beijingDate(point[0]))?.set('CN' + term, point[1])
    }
  }
  return days
}

export async function cnYields(signal: AbortSignal): Promise<Directory> {
  const end = beijingDate(Date.now())
  // 从上月月初取，跨月和假期也能取到前一个公布日。
  const first = new Date(end.slice(0, 7) + '-01')
  first.setUTCMonth(first.getUTCMonth() - 1)
  const url = chinaBond + '&startTime=' + first.toISOString().slice(0, 10) + '&endTime=' + end + '&locale=cn_ZH&qxmc=1'
  return directory(
    [...cnTerms.values()].map((term) => bond('CGB', term)),
    await load(url, signal, chinaDays),
  )
}

// https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html
// 欧洲央行按 1 欧元列示各币种。美元交叉盘只取同日的两条参考价相除，保留六位小数作展示。
const ecb = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml'
/* oxlint-disable katana-i18n/no-cjk-literal -- 货币和参考汇率的中文简称作为可搜索的品种数据下发 */
const currencies = {
  EUR: '欧元',
  USD: '美元',
  JPY: '日元',
  CZK: '捷克克朗',
  DKK: '丹麦克朗',
  GBP: '英镑',
  HUF: '匈牙利福林',
  PLN: '波兰兹罗提',
  RON: '罗马尼亚列伊',
  SEK: '瑞典克朗',
  CHF: '瑞士法郎',
  ISK: '冰岛克朗',
  NOK: '挪威克朗',
  TRY: '土耳其里拉',
  AUD: '澳元',
  BRL: '巴西雷亚尔',
  CAD: '加元',
  CNY: '人民币',
  HKD: '港元',
  IDR: '印尼盾',
  ILS: '以色列新谢克尔',
  INR: '印度卢比',
  KRW: '韩元',
  MXN: '墨西哥比索',
  MYR: '马来西亚林吉特',
  NZD: '新西兰元',
  PHP: '菲律宾比索',
  SGD: '新加坡元',
  THB: '泰铢',
  ZAR: '南非兰特',
}
type Currency = keyof typeof currencies
function fx(base: Currency, quote: Currency): Instrument {
  const code = base + quote
  const name =
    currencies[base] + '兑' + currencies[quote] + (base === 'EUR' ? ' · 欧洲央行日参考' : ' · 欧洲央行日参考折算')
  /* oxlint-enable katana-i18n/no-cjk-literal */
  return {
    ref: code + '.FX',
    code,
    symbol: code,
    venue: 'FX',
    category: 'forex',
    product: 'spot',
    base,
    quote,
    precision: 6,
    tickSize: 0.000001,
    name,
  }
}

function ecbDays(xml: string, pairs: Instrument[]): Days {
  const days: Days = new Map()
  for (const [, date, cube] of xml.matchAll(/<Cube\s+time=['"]([\d-]+)['"]\s*>([\s\S]*?)<\/Cube>/g)) {
    const row = day(days, date)
    if (!row) continue
    const rates = new Map([['EUR', 1]])
    for (const [, currency, rate] of cube.matchAll(
      /<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"](\d+(?:\.\d+)?)['"]\s*\/>/g,
    )) {
      if (Number(rate) > 0 && Number.isFinite(Number(rate))) rates.set(currency, Number(rate))
    }
    for (const { base, quote, code } of pairs) {
      const denominator = rates.get(base)
      const numerator = rates.get(quote)
      if (denominator && numerator) row.set(code, numerator / denominator)
    }
  }
  return days
}

export async function fxRates(signal: AbortSignal): Promise<Directory> {
  const pairs = (Object.keys(currencies) as Currency[]).flatMap((currency) => {
    if (currency === 'EUR') return []
    const direct = fx('EUR', currency)
    if (currency === 'USD') return [direct]
    const dollar = ['GBP', 'AUD', 'NZD'].includes(currency) ? fx(currency, 'USD') : fx('USD', currency)
    return [direct, dollar]
  })
  return directory(pairs, await load(ecb, signal, (text) => ecbDays(text, pairs)))
}
