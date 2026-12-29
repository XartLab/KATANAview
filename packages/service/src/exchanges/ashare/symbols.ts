// SPDX-License-Identifier: AGPL-3.0-only
// A 股的品种：ref 是品种 id「代码.场所」（600519.XSHG、000001.XSHE、920992.BJSE，决策记录 0044），沪的 000001 是上证指数、深的 000001 是平安银行，靠交易所分开。
// 上游各家的写法：腾讯 sh600519 / sz000001 / bj920992，东方财富 secid 1.600519（沪）/ 0.000001（深、京）。
// 品种类别按代码段认（下面的 KIND_RULES）：股票交给市场包的 boardOf（板块），ETF 与指数这里认；别的（债券、回购、B 股……）这一版不进目录。

import { boardOf, flagsOf, type SecurityKind } from '@katanaview/market/rules'
import { type Instrument } from '@katanaview/market/instruments'
import { withPinyin } from '../../pinyin.ts'

export type AshareVenue = 'XSHG' | 'XSHE' | 'BJSE'

export const ASHARE_VENUES: readonly AshareVenue[] = ['XSHG', 'XSHE', 'BJSE']

/** 上交所开业（1990-12-19）：回放、选日期的下限。 */
export const FIRST_TIME = Date.UTC(1990, 11, 19)

const PREFIX: Record<AshareVenue, 'sh' | 'sz' | 'bj'> = { XSHG: 'sh', XSHE: 'sz', BJSE: 'bj' }

export type AshareSymbol = { venue: AshareVenue; code: string }

export const refOf = ({ venue, code }: AshareSymbol): string => `${code}.${venue}`

/** ref 拆回（交易所，6 位代码）；不是 A 股的 ref 返回 null。 */
export function parseRef(ref: string): AshareSymbol | null {
  const dot = ref.lastIndexOf('.')
  const venue = ref.slice(dot + 1)
  const code = ref.slice(0, dot)
  if (dot <= 0 || !(ASHARE_VENUES as readonly string[]).includes(venue) || !/^\d{6}$/.test(code)) return null
  return { venue: venue as AshareVenue, code }
}

/** 腾讯的代码写法（sh600519）。 */
export const tencentSymbol = ({ venue, code }: AshareSymbol): string => `${PREFIX[venue]}${code}`

/** 东方财富的 secid：沪 1.，深与京 0.（#462 调研笔记第 1 节）。 */
export const eastmoneySecid = ({ venue, code }: AshareSymbol): string => `${venue === 'XSHG' ? 1 : 0}.${code}`

/** 腾讯、新浪的写法（sz300058）→ 股票的 ref；指数、ETF、债券这些不是股票的，和认不出的，是 null。 */
export function prefixedStockRef(text: string): string | null {
  const match = /^(sh|sz|bj)(\d{6})$/.exec(text)
  const venue = match && ASHARE_VENUES.find((candidate) => PREFIX[candidate] === match[1])
  return match && venue && boardOf(venue, match[2]) ? refOf({ venue, code: match[2] }) : null
}

/** 东方财富的 secid（1.601728、0.000422）→ 股票的 ref；别的市场（90. 板块、116. 港股、105. 美股）与不是股票的是 null。 */
export function secidStockRef(secid: string): string | null {
  const match = /^([01])\.(\d{6})$/.exec(secid)
  if (!match) return null
  const venues: readonly AshareVenue[] = match[1] === '1' ? ['XSHG'] : ['XSHE', 'BJSE']
  const venue = venues.find((candidate) => boardOf(candidate, match[2]))
  return venue ? refOf({ venue, code: match[2] }) : null
}

export type KindOf = { category: 'stocks' | 'indices'; kind: SecurityKind | 'index' }

/**
 * 代码段 → 类别（股票由 boardOf 认，不在这里）。出处：上交所《证券代码分配规则》（指数 000、ETF 51x / 56x / 58x）、
 * 深交所证券代码区间（指数 399、ETF 159）、北交所指数 899（北证 50 是 899050）；#462 调研笔记第 3 节。LOF 与别的基金这一版不收。
 */
const KIND_RULES: readonly { venue: AshareVenue; pattern: RegExp; kind: KindOf }[] = [
  { venue: 'XSHG', pattern: /^000/, kind: { category: 'indices', kind: 'index' } },
  { venue: 'XSHG', pattern: /^(51|56|58)/, kind: { category: 'stocks', kind: 'fund' } },
  { venue: 'XSHE', pattern: /^399/, kind: { category: 'indices', kind: 'index' } },
  { venue: 'XSHE', pattern: /^159/, kind: { category: 'stocks', kind: 'fund' } },
  { venue: 'BJSE', pattern: /^899/, kind: { category: 'indices', kind: 'index' } },
]

/** 这个代码进不进目录、是哪一类；不收的返回 null。 */
export function kindOf({ venue, code }: AshareSymbol): KindOf | null {
  if (boardOf(venue, code)) return { category: 'stocks', kind: 'stock' }
  return KIND_RULES.find((rule) => rule.venue === venue && rule.pattern.test(code))?.kind ?? null
}

/**
 * 腾讯成交量的单位：K 线给的是手（100 股），科创板（688、689）给的是股；东方财富的科创板也是手，不用这个（eastmoney.ts 的 LOT）（#462 调研笔记第 1 节；2026-10-23 真接口核对：
 * 600519 日 K 量 42491 × 100 × 收盘 ≈ 成交额，688981 的量 × 收盘 ≈ 成交额；东方财富北交所 920992 的 额 ÷ 收 ÷ 量 ≈ 100，也是手）。
 * 换成股：手 × 100。
 */
export const volumeScale = ({ venue, code }: AshareSymbol): number =>
  venue === 'XSHG' && /^68[89]/.test(code) ? 1 : 100

/** 一行代码表 → 品种目录的一项；不收的返回 null。 */
export function toInstrument(symbol: AshareSymbol, name: string): Instrument | null {
  const kind = kindOf(symbol)
  if (!kind) return null
  const board = kind.kind === 'stock' ? boardOf(symbol.venue, symbol.code) : null
  const flags = kind.kind === 'stock' ? flagsOf(name) : []
  return withPinyin({
    ref: refOf(symbol),
    code: symbol.code,
    symbol: symbol.code,
    venue: symbol.venue,
    category: kind.category,
    product: 'spot',
    base: symbol.code,
    quote: 'CNY',
    precision: kind.kind === 'fund' ? 3 : 2,
    tickSize: kind.kind === 'fund' ? 0.001 : 0.01,
    name,
    ...(board ? { board } : {}),
    ...(flags.length > 0 ? { flags } : {}),
    ...(kind.kind === 'fund' ? { kind: 'fund' as const } : {}),
  })
}
